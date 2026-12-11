# redis-clone

A Redis-compatible in-memory data store written from scratch in **Java 21**, using only `java.nio`: no Netty, no Spring, no runtime dependencies at all. It speaks the real Redis wire protocol (RESP2), so `redis-cli`, `redis-benchmark` and client libraries like Jedis talk to it unchanged.

Like Redis itself, it runs every command on **one event-loop thread** with a `Selector`, and supports strings, lists, hashes and sets, key expiry, AOF persistence with background rewrite, pub/sub, blocking `BLPOP`, and `MULTI`/`EXEC` transactions.

```
$ redis-cli -p 6379
127.0.0.1:6379> SET greeting "hello" EX 60
OK
127.0.0.1:6379> TTL greeting
(integer) 60
127.0.0.1:6379> LPUSH jobs a b c
(integer) 3
127.0.0.1:6379> LRANGE jobs 0 -1
1) "c"
2) "b"
3) "a"
```

## Contents

- [Architecture](#architecture)
- [Supported commands](#supported-commands)
- [Design decisions and trade-offs](#design-decisions-and-trade-offs)
- [Build and run](#build-and-run)
- [Connect with redis-cli (Docker)](#connect-with-redis-cli-docker)
- [Testing](#testing)
- [Benchmarks](#benchmarks)
- [What I'd add next](#what-id-add-next)

## Architecture

```mermaid
flowchart LR
    subgraph Clients
        C1[redis-cli]
        C2[Jedis / app]
        C3[redis-benchmark]
    end

    subgraph EL["Event-loop thread (all commands run here)"]
        SEL[Selector<br/>accept / read / write]
        PAR["RespParser<br/>(per client, resumable)"]
        DIS[CommandDispatcher<br/>lookup, arity, MULTI queueing]
        REG[CommandRegistry]
        DB[(Database<br/>dict + expire table)]
        PS[PubSub]
        BLK[BlockingManager<br/>BLPOP waiters + timeouts]
        OUT[Per-client reply buffers]
        CRON[cron, 10x per second<br/>active expiry, AOF rewrite check]
    end

    subgraph BG["Background threads"]
        FS[aof-fsync<br/>everysec]
        RW[aof-rewrite<br/>serializes snapshot]
    end

    AOF[(appendonly.aof)]

    C1 & C2 & C3 <-->|TCP, RESP2| SEL
    SEL --> PAR --> DIS --> REG
    REG --> DB
    REG --> PS
    REG --> BLK
    DB --> OUT
    PS --> OUT
    BLK --> OUT
    OUT -->|beforeSleep: flush| SEL
    DIS -->|write commands| AOFBUF[AOF buffer]
    AOFBUF -->|beforeSleep: write, before replies| AOF
    FS -.->|fsync| AOF
    RW -.->|new file, atomic rename| AOF
    CRON --> DB
```

### One event-loop iteration

```
while running:
    beforeSleep()   1. run commands of clients just unblocked from BLPOP
                    2. write this iteration's AOF buffer (fsync if appendfsync=always)
                    3. flush every client's reply buffer to its socket
    select(timeout) sleep until a socket is ready, the next cron tick, or the next BLPOP timeout
    handle events   accept / read + parse + execute every complete command / finish writes
    expire BLPOP timeouts
    cron()          every 100 ms: active expiry, AOF rewrite completion, auto-rewrite
```

### Package layout

| Package | What's in it |
|---|---|
| `server` | `RedisServer` (selector loop), `Client` (per-connection state and buffers), `CommandDispatcher`, `PubSub`, `BlockingManager`, `ServerConfig` |
| `protocol` | `ByteBuf` (growable buffer with read/write indices), `RespParser` (incremental, resumable), `RespWriter` (encoder), `RespValue` (all RESP2 types) |
| `command` | `Command` interface, `CommandRegistry`, and command families: `StringCommands`, `KeyCommands`, `ListCommands`, `HashCommands`, `SetCommands`, `PubSubCommands`, `TransactionCommands`, `ServerCommands`, `ConnectionCommands` |
| `store` | `Database` (keyspace + expiry), `ExpireTable`, `ByteString` (binary-safe key), `RedisList` / `RedisHash` / `RedisSet`, `GlobMatcher` |
| `persistence` | `AppendOnlyFile`, `AofLoader`, `AofRewriter`, `FsyncPolicy` |

## Supported commands

| Group | Commands |
|---|---|
| Connection | `PING`, `ECHO`, `QUIT`, `SELECT 0`, `COMMAND` (returns an empty array so `redis-cli` is happy) |
| Strings | `SET` (`EX`, `PX`, `EXAT`, `PXAT`, `NX`, `XX`, `GET`, `KEEPTTL`), `GET`, `MGET`, `MSET`, `INCR`, `DECR`, `INCRBY`, `DECRBY`, `STRLEN` |
| Keys | `DEL`, `EXISTS`, `KEYS` (glob patterns), `TYPE`, `DBSIZE`, `FLUSHALL` |
| Expiry | `EXPIRE`, `PEXPIRE`, `EXPIREAT`, `PEXPIREAT` (with `NX`/`XX`/`GT`/`LT`), `TTL`, `PTTL`, `PERSIST` |
| Lists | `LPUSH`, `RPUSH`, `LPOP`, `RPOP` (with count), `LRANGE`, `LLEN`, `BLPOP`, `BRPOP` |
| Hashes | `HSET`, `HGET`, `HGETALL`, `HDEL`, `HEXISTS`, `HLEN` |
| Sets | `SADD`, `SREM`, `SMEMBERS`, `SISMEMBER`, `SCARD` |
| Pub/Sub | `SUBSCRIBE`, `UNSUBSCRIBE`, `PSUBSCRIBE`, `PUNSUBSCRIBE`, `PUBLISH` |
| Transactions | `MULTI`, `EXEC`, `DISCARD` |
| Server | `BGREWRITEAOF`, `CONFIG GET`, `INFO` |

Errors match Redis's text exactly, e.g. `WRONGTYPE Operation against a key holding the wrong kind of value`, `ERR unknown command 'FOO', with args beginning with: ...`, `ERR wrong number of arguments for 'get' command`, `EXECABORT Transaction discarded because of previous errors.`

## Design decisions and trade-offs

### Why single-threaded?

All commands run on one thread, exactly like Redis:

- **No locks, no races.** Every command sees and modifies the dataset atomically. `INCR` is trivially atomic, `MULTI`/`EXEC` isolation is free (nothing else can run between the queued commands), and `PUBLISH` can write into other clients' buffers safely.
- **The CPU is rarely the bottleneck.** A command is microseconds of in-memory work. Throughput is dominated by syscalls and the network, which non-blocking I/O with a `Selector` handles for thousands of connections on one thread.
- **Cost:** a slow command (`KEYS *` on millions of keys, `LRANGE 0 -1` on a huge list) stalls *every* client, and one server process only uses one core for commands. Redis's answer is to run several instances (cluster) and to keep commands O(1) or O(log n) wherever possible.
- Work that *must* not stall the loop runs on separate threads: `fsync` (with `everysec`) and serializing the AOF rewrite.

### Parsing: partial reads and pipelining

TCP delivers a byte stream, not messages. One `read()` can return half a command, or fifty commands at once. Each client therefore has its own query buffer (`ByteBuf`) and its own `RespParser`:

- The parser is a **resumable state machine** (like Redis's `processMultibulkBuffer`). It remembers how many arguments are still missing and the length of the bulk string it's waiting for, and consumes fully parsed arguments right away. When the next chunk arrives it continues at the exact argument it stopped at, with no re-scanning (re-scanning would be O(n²) for a large command trickling in).
- The server calls the parser **in a loop** after each read until it returns "incomplete". That loop is what makes **pipelining** work, and all replies of one read are flushed in a single `write()`.
- Inline commands (`PING\r\n` typed into telnet) are supported too, with shell-like quoting.
- Limits protect memory: inline commands at most 64 KB, at most 1M arguments, bulk strings at most 512 MB, and an argument array is never preallocated from the client's claimed count.

### Lazy vs active expiry

Expiry deadlines live in a separate table, as in Redis:

- **Lazy:** every key lookup first checks the deadline and deletes the key if it has passed. A client can never read an expired key, and it costs one hash lookup (skipped entirely when no key has a TTL). But a key that is never touched again would stay in memory forever.
- **Active:** 10 times per second the cron samples **20 random keys that have a TTL**, deletes the expired ones, and **repeats if more than 25% of the sample was expired**. This is probabilistic: it keeps the share of expired-but-unreclaimed keys low without ever scanning the whole keyspace. It is capped at 25% of the cron interval, so a mass expiry can't freeze the server; leftovers are handled on the next tick.
- Random sampling needs O(1) "pick a random key with a TTL", which a `HashMap` can't do. `ExpireTable` stores entries both in a `HashMap` (lookup by key) and in a dense array (random pick by index), with O(1) swap-with-last removal.

### AOF and fsync policies

Every write command is appended to `appendonly.aof` in RESP format, and replaying the file rebuilds the dataset.

| `appendfsync` | What happens | Worst-case loss on power failure | Cost |
|---|---|---|---|
| `always` | `fsync` before replying, once per event-loop iteration | nothing acknowledged is lost | every iteration waits for the disk |
| `everysec` (default) | background thread `fsync`s once a second | about 1 second of writes | negligible |
| `no` | the OS flushes when it wants | up to ~30 s (OS-dependent) | none |

Details that matter:

- **Group commit:** commands are buffered and written with one `write()` (and one `fsync` with `always`) per loop iteration, so 50 concurrent writers cost one disk flush, not 50.
- **Write before reply:** the AOF buffer is flushed *before* replies are sent, so a client never sees `+OK` for a write that only exists in memory.
- **Determinism:** relative times are logged as absolute ones (`SET k v EX 10` becomes `SET k v PXAT <ms>`, `EXPIRE` becomes `PEXPIREAT`), a served `BLPOP` is logged as `LPOP`, and no-op writes (`DEL` of a missing key) aren't logged. Replaying gives the same state, at any later time.
- **Truncated tail:** a crash mid-write can leave half a command at the end of the file. It was never acknowledged, so on startup it is dropped with a warning and the file is truncated back to the last complete command. An unfinished `MULTI` block is dropped as a whole. Corruption in the *middle* of the file fails startup loudly instead.
- **Write errors** (disk full) make the server reject write commands with `MISCONF` until writes succeed again.

#### BGREWRITEAOF without fork()

Redis compacts the AOF by `fork()`ing: the child gets a copy-on-write snapshot of memory for free. The JVM can't fork, so the rewrite works like this:

1. **On the event loop:** take a *shallow* snapshot. Container structures are copied, but values are shared, which is safe because stored byte arrays are never mutated in place. From now on, every write command is also captured in a rewrite buffer.
2. **On the rewrite thread:** serialize the snapshot as the minimal commands (`SET`, `RPUSH`/`HSET`/`SADD` in batches of 64, `PEXPIREAT`) to a temp file and fsync it.
3. **Back on the event loop (cron):** append the rewrite buffer to the temp file, fsync, and atomically rename it over the old AOF. A crash at any point leaves either the full old file or the full new one.

Trade-off versus fork: the snapshot copy is O(keys + elements) on the event loop and needs extra memory for the copied structures, whereas fork's copy-on-write is nearly free. Auto-rewrite triggers at 100% growth over a 64 MB minimum, like Redis's defaults.

### Blocking BLPOP on a single thread

The event-loop thread can never actually block: if it waited for a list to fill, nobody could push to it. So "blocked" is just a **state of the client**:

1. `BLPOP` on empty lists registers the client in a per-key FIFO queue, sends **no reply**, and returns. The loop moves on to other clients. Commands the client pipelined after `BLPOP` wait unparsed in its buffer.
2. `LPUSH`/`RPUSH` on a key with waiters marks the key "ready". Nobody is served mid-command, because inside a `MULTI` the list might still change.
3. After the whole command finishes, ready keys are served in FIFO order (first blocked, first served) while elements remain. Each served client gets its `[key, element]` reply, is removed from all the keys it waited on, and has its pipelined commands resumed.
4. Timeouts live in a `TreeSet` ordered by deadline. `select()` never sleeps past the earliest one, so timeouts fire on time with no scanning.
5. Inside `MULTI`/`EXEC`, `BLPOP` on an empty list returns nil immediately (as in Redis), because blocking there would stall the transaction forever.

### Other decisions

- **Binary safety:** keys and members are `ByteString` (a `byte[]` with content-based `equals`/`hashCode` and a cached hash), not `String`, so arbitrary bytes round-trip unchanged.
- **Data structures:** lists are `ArrayDeque` (O(1) at both ends, no per-node objects, unlike `LinkedList`), hashes are `HashMap`, and sets are `HashSet`. Redis uses compact encodings (listpack/quicklist/intset) to save memory; this clone favors simplicity.
- **Replies are batched:** commands append to a per-client output buffer, and the loop flushes all pending clients once per iteration. Only when the kernel's send buffer is full does a client get `OP_WRITE` interest, which is removed once drained (otherwise `select()` would spin).
- **Transactions:** commands are syntax-checked and queued; a queueing error aborts `EXEC` (`EXECABORT`); runtime errors don't roll back. All of this matches Redis.

## Build and run

Requirements: **Java 21+** and **Maven 3.9+**.

```powershell
mvn package                 # builds target/redis-clone.jar (runs unit tests)
java -jar target/redis-clone.jar
```

Options (Redis-style names):

```text
--port <n>                          TCP port, 0 = pick a free port (default 6379)
--bind <addr>                       address to listen on (default 0.0.0.0)
--appendonly yes|no                 enable AOF persistence (default no)
--appendfsync always|everysec|no    fsync policy (default everysec)
--appendfilename <name>             AOF file name (default appendonly.aof)
--dir <path>                        directory for the AOF (default .)
--auto-aof-rewrite-percentage <n>   growth that triggers a rewrite, 0 = off (default 100)
--auto-aof-rewrite-min-size <size>  e.g. 64mb (default 64mb)
--hz <n>                            cron frequency (default 10)
```

Example with persistence:

```powershell
java -jar target/redis-clone.jar --port 6380 --appendonly yes --appendfsync always --dir data
```

> **Windows note:** on some Windows machines the JDK can't create the internal AF_UNIX socket that `Selector.open()` uses in `%TEMP%`, and startup fails with `Unable to establish loopback connection`. Point it at another folder:
> `java -Djdk.net.unixdomain.tmpdir=. -jar target/redis-clone.jar`. The Maven build already does this for the tests.

## Connect with redis-cli (Docker)

You don't need Redis installed. Run the official image's CLI and point it at your machine:

```powershell
docker run -it --rm redis redis-cli -h host.docker.internal
```

(Add `-p 6380` if you started the server on another port.) On Linux, add `--add-host=host.docker.internal:host-gateway` to the `docker run` command.

Try pub/sub with two terminals:

```text
# terminal 1                        # terminal 2
SUBSCRIBE news                      PUBLISH news "hello"
```

and blocking pops:

```text
# terminal 1                        # terminal 2
BLPOP jobs 0                        RPUSH jobs job-1
```

## Testing

```powershell
mvn verify
```

runs **126 tests**:

- **Unit tests** (`*Test`, Surefire): the RESP parser fed byte by byte, split at every possible offset, pipelined, inline, binary and malformed input; the encoder for every type; `ByteBuf`; the store and both expiry mechanisms with a fake clock; glob matching; the AOF loader with truncation at every byte of the last command; the command lookup table.
- **Integration tests** (`*IT`, Failsafe): a real server on a random port, driven by **Jedis** and raw sockets. They cover every command family, exact `WRONGTYPE` and error texts, pub/sub wire format, `BLPOP` ordering, timeouts and pipelining, transaction isolation under concurrent clients, and **persistence: write, stop, restart, check** for all three fsync policies, a truncated AOF, and `BGREWRITEAOF` with concurrent writes.

CI runs `mvn verify` on every push (`.github/workflows/ci.yml`).

## Benchmarks

**Setup.** Windows 11 laptop, Docker Desktop (WSL2 VM with 16 vCPUs, 8 GB). Real Redis (`redis:7.4`, persistence off) and the clone (`eclipse-temurin:21-jre`, `-Xms1g -Xmx1g`, AOF off) each ran in a container on the same Docker network, and `redis-benchmark` ran in a third container on that network, so both servers were measured over exactly the same network path. The clone got a JIT warm-up pass before measuring. Requests per second (higher is better). Reproduce with `scripts/benchmark.sh` (raw CSVs are in `bench/results/`).

**No pipelining:** 50 clients, 1 benchmark thread, 200,000 requests per test

| Test | Redis 7.4 | clone (before) | clone (after) | after vs before | after vs Redis | p50 ms Redis / clone |
|---|---:|---:|---:|---:|---:|---:|
| PING_INLINE | 120,992 | 117,994 | 115,407 | -2% | 95% | 0.207 / 0.223 |
| PING_MBULK | 120,048 | 117,786 | 116,959 | -1% | 97% | 0.215 / 0.223 |
| SET | 121,581 | 122,175 | 118,554 | -3% | 98% | 0.207 / 0.215 |
| GET | 122,474 | 120,337 | 120,337 | +0% | 98% | 0.207 / 0.215 |
| INCR | 123,077 | 120,700 | 120,919 | +0% | 98% | 0.207 / 0.215 |
| LPUSH | 124,301 | 120,773 | 119,760 | -1% | 96% | 0.207 / 0.215 |
| RPUSH | 125,865 | 121,286 | 119,048 | -2% | 95% | 0.207 / 0.215 |
| LPOP | 125,471 | 121,433 | 122,324 | +1% | 97% | 0.207 / 0.207 |
| RPOP | 125,392 | 122,850 | 117,233 | -5% | 93% | 0.199 / 0.215 |
| SADD | 123,609 | 120,337 | 119,546 | -1% | 97% | 0.207 / 0.215 |
| HSET | 125,078 | 120,700 | 118,906 | -1% | 95% | 0.207 / 0.215 |
| LRANGE_100 | 59,916 | 58,928 | 58,841 | -0% | 98% | 0.423 / 0.431 |
| MSET (10 keys) | 135,962 | 129,702 | 121,359 | -6% | 89% | 0.191 / 0.207 |

**Pipeline depth 16:** 50 clients, 4 benchmark threads, 5,000,000 requests per test

| Test | Redis 7.4 | clone (before) | clone (after) | after vs before | after vs Redis | p50 ms Redis / clone |
|---|---:|---:|---:|---:|---:|---:|
| PING_INLINE | 1,332,623 | 1,332,978 | 1,665,556 | +25% | 125% | 0.543 / 0.407 |
| PING_MBULK | 1,427,756 | 1,249,688 | 1,816,860 | +45% | 127% | 0.511 / 0.375 |
| SET | 1,249,375 | 1,175,917 | 1,537,988 | +31% | 123% | 0.591 / 0.431 |
| GET | 1,249,063 | 1,249,063 | 1,665,556 | +33% | 133% | 0.575 / 0.391 |
| INCR | 1,249,375 | 1,110,371 | 1,537,515 | +38% | 123% | 0.583 / 0.447 |
| LPUSH | 1,110,371 | 1,175,641 | 1,537,043 | +31% | 138% | 0.663 / 0.431 |
| RPUSH | 1,175,917 | 1,249,063 | 1,537,515 | +23% | 131% | 0.615 / 0.431 |
| LPOP | 1,051,525 | 1,332,978 | 1,666,111 | +25% | 158% | 0.695 / 0.407 |
| RPOP | 1,110,618 | 1,332,978 | 1,666,111 | +25% | 150% | 0.655 / 0.407 |
| SADD | 1,175,641 | 1,176,194 | 1,537,515 | +31% | 131% | 0.583 / 0.439 |
| HSET | 1,175,641 | 1,175,917 | 1,537,988 | +31% | 131% | 0.623 / 0.447 |
| LRANGE_100 | 277,146 | 434,179 | 453,926 | +5% | 164% | 2.287 / 1.159 |
| MSET (10 keys) | 587,337 | 908,265 | 999,400 | +10% | 170% | 1.263 / 0.663 |

### Reading these numbers honestly

- **Without pipelining, both servers are network-bound.** Every request is a full round trip through Docker's virtual network, and both sit at about 120k requests/s with the same median latency. The clone stays within a few percent of Redis, which mostly says the event loop adds no meaningful latency of its own. For the same reason, the before/after differences in that table (−6% to +1%) are run-to-run noise: the optimizations can't show up when the CPU isn't the bottleneck.
- **With pipelining, the clone shows higher numbers than Redis. That does not mean it's "faster than Redis".** Real Redis does work per command that this clone skips: per-command statistics and latency tracking, keyspace-notification checks, the LRU/LFU clock, ACL checks, client output-buffer limits, and memory accounting for `maxmemory`. It also frees memory on its main thread, whereas the JVM's garbage collector reclaims memory on *other* cores. And `redis-benchmark --threads` measures time in 250 ms steps, so these multi-second runs carry roughly ±5–8% of quantization noise. The fair conclusion: the clone's hot path (parse → lookup → execute → reply) is in the same league as Redis's.
- **This is a single machine with a virtualized network**, not a production benchmark. Treat the relative numbers (before vs. after, clone vs. Redis on the same path) as meaningful, and the absolute numbers as not.

### Finding and fixing the hot spots

I profiled the clone under `redis-benchmark` load with **Java Flight Recorder** (`-XX:StartFlightRecording`) and looked at CPU samples and allocation samples on the event-loop thread:

| Finding (from the profile) | Fix |
|---|---|
| **33% of event-loop CPU** in `ByteBuf.ensureWritable`, all from big `LRANGE` replies: when a client's socket couldn't take a reply in one go, the unsent bytes stayed at the front of its output buffer, and every following reply **moved that whole backlog forward again** to make room (repeated memmove, O(n²) in the worst case). | Compact only when it moves fewer bytes than it frees (`readable <= readIndex`), otherwise double the buffer, which keeps the copying amortized linear. (LRANGE throughput rose only ~5%: once that copying was gone, decoding 100-element replies in the benchmark client is the likely limit.) |
| **~18% of all bytes allocated** were the command lookup: every command name was lower-cased into a new `char[]` and `String` just to probe a `HashMap`. | An open-addressing table hashed directly over the raw bytes with ASCII case folding: zero allocation per lookup. |
| **~16% of allocations** were `ByteBuffer.wrap(...)` objects, one per socket read and write. | Each `ByteBuf` keeps one reusable NIO view and only moves its position/limit. |
| The selected-key `HashSet` and its iterator were churned every loop iteration. | `Selector.select(Consumer, timeout)`, which hands ready keys over directly. |

The remaining allocations are inherent to the design: the argument arrays themselves (`byte[]` per argument, which become the stored values) and `ByteString` key wrappers. Removing them would need pooling or off-heap storage, which is a bigger redesign for a smaller gain.

## What I'd add next

- **Replication:** a replica connects, receives a snapshot followed by the stream of write commands (the same stream the AOF already gets via `propagate()`), with offsets so a reconnecting replica can resume instead of doing a full resync.
- **RDB snapshots:** a compact binary point-in-time dump for fast restarts and backups, built on the same snapshot mechanism as the AOF rewrite.
- **Cluster mode:** 16384 hash slots split across nodes, `MOVED`/`ASK` redirects, and gossip for failure detection.
- **Memory efficiency:** compact encodings for small collections (like Redis's listpack and intset), `maxmemory` with LRU/LFU eviction, and output-buffer limits for slow pub/sub subscribers.
- **More commands:** sorted sets (skip list + hash map), `WATCH` for optimistic locking, `SCAN` (cursor-based iteration that doesn't block like `KEYS`), and RESP3.
- **Multi-threaded I/O:** like Redis 6, parse and write on I/O threads while still executing commands on one thread.
