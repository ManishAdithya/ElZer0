// Reference for every command registered in CommandRegistry.createDefault() (58).
// Checked against the Java sources in src/main/java/io/github/manishadithya/redis/command.
// run: true  -> the example can run in the in-browser simulation of the command layer
// run: false -> needs the real Java server (a second connection, the AOF, or server state)

const SRC = 'https://github.com/ManishAdithya/ElZer0/blob/main/src/main/java/io/github/manishadithya/redis/command/';

export const GROUP_ORDER = ['Strings', 'Lists', 'Hashes', 'Sets', 'Keys', 'Transactions', 'Pub/Sub', 'Server', 'Connection'];

export const GROUP_FILES = {
  Connection: SRC + 'ConnectionCommands.java',
  Strings: SRC + 'StringCommands.java',
  Keys: SRC + 'KeyCommands.java',
  Lists: SRC + 'ListCommands.java',
  Hashes: SRC + 'HashCommands.java',
  Sets: SRC + 'SetCommands.java',
  'Pub/Sub': SRC + 'PubSubCommands.java',
  Transactions: SRC + 'TransactionCommands.java',
  Server: SRC + 'ServerCommands.java',
};

const c = (group, name, syntax, summary, returns, complexity, example, run = true, note = '') =>
  ({ group, name, syntax, summary, returns, complexity, example, run, note, response: JAVA_REPLIES[name] ?? null });

// Replies of the real Java server for the examples the browser can't run (defaults, fresh connection).
const JAVA_REPLIES = {
  "QUIT": "OK",
  "SUBSCRIBE": "1) \"subscribe\"\n2) \"news\"\n3) (integer) 1",
  "PSUBSCRIBE": "1) \"psubscribe\"\n2) \"news.*\"\n3) (integer) 1",
  "UNSUBSCRIBE": "1) \"unsubscribe\"\n2) (nil)\n3) (integer) 0",
  "PUNSUBSCRIBE": "1) \"punsubscribe\"\n2) (nil)\n3) (integer) 0",
  "BGREWRITEAOF": "Background append only file rewriting started",
  "CONFIG": "1) \"client-output-buffer-limit\"\n2) \"normal 268435456 67108864 60 pubsub 33554432 8388608 60\"",
  "INFO": "# Stats\ntotal_connections_received:1\ntotal_commands_processed:1\n\u2026\nexpired_keys:0"
};

export const COMMANDS = [
  // ---------------------------------------------------------------- connection
  c('Connection', 'PING', 'PING [message]', 'Checks the connection. In subscribed mode it replies with a ["pong", message] array instead.', 'Simple string PONG, or the message as a bulk string.', 'O(1)', 'PING'),
  c('Connection', 'ECHO', 'ECHO message', 'Returns the message unchanged.', 'Bulk string.', 'O(1)', 'ECHO "hello world"'),
  c('Connection', 'COMMAND', 'COMMAND [subcommand ...]', 'Exists so redis-cli can start; command introspection is not implemented.', 'Always an empty array.', 'O(1)', 'COMMAND'),
  c('Connection', 'AUTH', 'AUTH [default] password', 'Authenticates the connection when the server runs with --requirepass. Without a password configured, AUTH password is an error and AUTH default <anything> succeeds.', 'OK, or a WRONGPASS error.', 'O(N), N = password length (SHA-256 digests compared in constant time)', 'AUTH default anything'),
  c('Connection', 'SELECT', 'SELECT index', 'Only database 0 exists; SELECT 0 is accepted for client compatibility.', 'OK, or "ERR DB index is out of range".', 'O(1)', 'SELECT 0'),
  c('Connection', 'QUIT', 'QUIT', 'Replies OK, then the server closes the connection once the reply is sent. Allowed before AUTH and in subscribed mode.', 'OK.', 'O(1)', 'QUIT', false, 'Would close the console connection.'),

  // ---------------------------------------------------------------- strings
  c('Strings', 'SET', 'SET key value [NX | XX] [GET] [EX s | PX ms | EXAT unix-s | PXAT unix-ms | KEEPTTL]', 'Stores a string, replacing any value and type. Clears an existing TTL unless KEEPTTL. The AOF always records the absolute deadline (SET … PXAT).', 'OK; nil if NX/XX stopped it; with GET, the old value (or nil).', 'O(1)', 'SET session:9 alice EX 60 NX'),
  c('Strings', 'GET', 'GET key', 'Reads a string value.', 'Bulk string, or nil. WRONGTYPE if the key holds another type.', 'O(1)', 'GET session:9'),
  c('Strings', 'STRLEN', 'STRLEN key', 'Length of the string value in bytes.', 'Integer (0 if the key does not exist).', 'O(1)', 'STRLEN session:9'),
  c('Strings', 'INCR', 'INCR key', 'Adds 1 to a 64-bit signed integer stored as a string; a missing key counts as 0. Keeps the TTL.', 'Integer: the new value. Error on a non-integer or overflow.', 'O(1)', 'INCR page:views'),
  c('Strings', 'DECR', 'DECR key', 'Subtracts 1, like INCR.', 'Integer: the new value.', 'O(1)', 'DECR stock:42'),
  c('Strings', 'INCRBY', 'INCRBY key increment', 'Adds a 64-bit increment.', 'Integer: the new value.', 'O(1)', 'INCRBY page:views 10'),
  c('Strings', 'DECRBY', 'DECRBY key decrement', 'Subtracts a 64-bit decrement.', 'Integer: the new value.', 'O(1)', 'DECRBY stock:42 5'),
  c('Strings', 'MGET', 'MGET key [key ...]', 'Reads several keys. Never fails with WRONGTYPE: other types read as nil.', 'Array of bulk strings or nils, in argument order.', 'O(N), N = number of keys', 'MGET session:9 page:views missing'),
  c('Strings', 'MSET', 'MSET key value [key value ...]', 'Sets several strings at once (atomically, like every command here).', 'OK.', 'O(N), N = number of keys', 'MSET a 1 b 2 c 3'),

  // ---------------------------------------------------------------- keys
  c('Keys', 'DEL', 'DEL key [key ...]', 'Deletes keys of any type.', 'Integer: how many existed.', 'O(N), N = number of keys (freeing memory is left to the GC)', 'DEL a b c'),
  c('Keys', 'EXISTS', 'EXISTS key [key ...]', 'Counts existing keys; a key named twice counts twice.', 'Integer.', 'O(N), N = number of keys', 'EXISTS page:views page:views'),
  c('Keys', 'KEYS', 'KEYS pattern', 'Glob match over the whole keyspace: * ? [abc] [^a] [a-z] and \\ escapes. Blocks every client while it scans.', 'Array of key names.', 'O(N), N = keys in the database', 'KEYS *:*'),
  c('Keys', 'TYPE', 'TYPE key', 'Type of the value.', 'Simple string: string, list, hash, set or none.', 'O(1)', 'TYPE page:views'),
  c('Keys', 'DBSIZE', 'DBSIZE', 'Number of keys in the database.', 'Integer.', 'O(1)', 'DBSIZE'),
  c('Keys', 'FLUSHALL', 'FLUSHALL [SYNC | ASYNC]', 'Deletes every key. SYNC and ASYNC are accepted and behave the same.', 'OK.', 'O(N), N = keys in the database', 'FLUSHALL'),
  c('Keys', 'EXPIRE', 'EXPIRE key seconds [NX | XX | GT | LT]', 'Sets a TTL. NX: only if none; XX: only if one exists; GT/LT: only if the new deadline is later/earlier (no TTL counts as infinite). Logged to the AOF as PEXPIREAT.', 'Integer: 1 if set, 0 if the key is missing or an option prevented it.', 'O(1)', 'EXPIRE page:views 120'),
  c('Keys', 'PEXPIRE', 'PEXPIRE key milliseconds [NX | XX | GT | LT]', 'EXPIRE in milliseconds.', 'Integer: 1 or 0.', 'O(1)', 'PEXPIRE page:views 1500 LT'),
  c('Keys', 'EXPIREAT', 'EXPIREAT key unix-seconds [NX | XX | GT | LT]', 'Sets an absolute deadline. A time in the past expires the key at once.', 'Integer: 1 or 0.', 'O(1)', 'EXPIREAT page:views 4102444800 NX'),
  c('Keys', 'PEXPIREAT', 'PEXPIREAT key unix-ms [NX | XX | GT | LT]', 'Absolute deadline in milliseconds. This is the form the AOF stores.', 'Integer: 1 or 0.', 'O(1)', 'PEXPIREAT page:views 4102444800000 LT'),
  c('Keys', 'TTL', 'TTL key', 'Remaining time to live in seconds (rounded).', 'Integer: seconds; -1 = no TTL; -2 = no such key.', 'O(1)', 'TTL page:views'),
  c('Keys', 'PTTL', 'PTTL key', 'Remaining time to live in milliseconds.', 'Integer: ms; -1 = no TTL; -2 = no such key.', 'O(1)', 'PTTL page:views'),
  c('Keys', 'PERSIST', 'PERSIST key', 'Removes the TTL.', 'Integer: 1 if a TTL was removed, otherwise 0.', 'O(1)', 'PERSIST page:views'),

  // ---------------------------------------------------------------- lists
  c('Lists', 'LPUSH', 'LPUSH key element [element ...]', 'Inserts at the head, one at a time: LPUSH k a b c leaves c b a. Wakes clients blocked on the key once the command finishes.', 'Integer: the new length.', 'O(N), N = elements pushed', 'LPUSH queue a b c'),
  c('Lists', 'RPUSH', 'RPUSH key element [element ...]', 'Appends at the tail.', 'Integer: the new length.', 'O(N), N = elements pushed', 'RPUSH queue d e'),
  c('Lists', 'LPOP', 'LPOP key [count]', 'Removes from the head. An emptied list deletes its key.', 'Bulk string or nil; with count, an array (nil if the key is missing).', 'O(1); O(N) with count', 'LPOP queue 2'),
  c('Lists', 'RPOP', 'RPOP key [count]', 'Removes from the tail.', 'Bulk string or nil; with count, an array.', 'O(1); O(N) with count', 'RPOP queue'),
  c('Lists', 'LLEN', 'LLEN key', 'Length of the list.', 'Integer.', 'O(1)', 'LLEN queue'),
  c('Lists', 'LRANGE', 'LRANGE key start stop', 'Elements between two inclusive indexes; negative indexes count from the end. Walks from whichever end is nearer.', 'Array.', 'O(S + N): S = distance to the nearer end, N = elements returned', 'LRANGE queue 0 -1'),
  c('Lists', 'BLPOP', 'BLPOP key [key ...] timeout', 'Pops from the first non-empty list. If all are empty, the client is parked (no thread blocks) until a push or the timeout (seconds, 0 = forever). Inside MULTI it never blocks and returns nil. A served pop is logged to the AOF as LPOP.', 'Array [key, element], or nil on timeout.', 'O(N), N = keys checked', 'BLPOP queue 1', true, 'The browser console can\'t park a client: it only runs the non-blocking case. See section 04.'),
  c('Lists', 'BRPOP', 'BRPOP key [key ...] timeout', 'BLPOP from the tail.', 'Array [key, element], or nil on timeout.', 'O(N), N = keys checked', 'BRPOP queue 1', true, 'Non-blocking case only in the browser.'),

  // ---------------------------------------------------------------- hashes
  c('Hashes', 'HSET', 'HSET key field value [field value ...]', 'Sets one or more fields.', 'Integer: fields that were new (updates don\'t count).', 'O(N), N = field/value pairs', 'HSET user:1 name ada lang java'),
  c('Hashes', 'HGET', 'HGET key field', 'Reads one field.', 'Bulk string, or nil.', 'O(1)', 'HGET user:1 name'),
  c('Hashes', 'HGETALL', 'HGETALL key', 'Every field and value, flattened (RESP2).', 'Array [field, value, field, value, …].', 'O(N), N = fields', 'HGETALL user:1'),
  c('Hashes', 'HDEL', 'HDEL key field [field ...]', 'Deletes fields; an emptied hash deletes its key.', 'Integer: fields removed.', 'O(N), N = fields given', 'HDEL user:1 lang'),
  c('Hashes', 'HEXISTS', 'HEXISTS key field', 'Whether the field exists.', 'Integer: 1 or 0.', 'O(1)', 'HEXISTS user:1 name'),
  c('Hashes', 'HLEN', 'HLEN key', 'Number of fields.', 'Integer.', 'O(1)', 'HLEN user:1'),

  // ---------------------------------------------------------------- sets
  c('Sets', 'SADD', 'SADD key member [member ...]', 'Adds members.', 'Integer: members that were new.', 'O(N), N = members given', 'SADD tags java redis nio'),
  c('Sets', 'SREM', 'SREM key member [member ...]', 'Removes members; an emptied set deletes its key.', 'Integer: members removed.', 'O(N), N = members given', 'SREM tags nio'),
  c('Sets', 'SMEMBERS', 'SMEMBERS key', 'All members, in hash order.', 'Array.', 'O(N), N = set size', 'SMEMBERS tags'),
  c('Sets', 'SISMEMBER', 'SISMEMBER key member', 'Membership test.', 'Integer: 1 or 0.', 'O(1)', 'SISMEMBER tags java'),
  c('Sets', 'SCARD', 'SCARD key', 'Number of members.', 'Integer.', 'O(1)', 'SCARD tags'),

  // ---------------------------------------------------------------- pub/sub
  c('Pub/Sub', 'PUBLISH', 'PUBLISH channel message', 'Sends a message to every subscriber of the channel and of each matching pattern.', 'Integer: how many clients received it.', 'O(N + M): N = subscribers, M = patterns', 'PUBLISH news hello', true, 'The browser console has no other connections, so it always returns 0.'),
  c('Pub/Sub', 'SUBSCRIBE', 'SUBSCRIBE channel [channel ...]', 'Enters subscribed mode, where only (P)(UN)SUBSCRIBE, PING and QUIT are allowed (RESP2).', 'One [subscribe, channel, count] array per channel, then [message, channel, payload] pushes.', 'O(N), N = channels', 'SUBSCRIBE news', false, 'Needs a second real connection to be useful.'),
  c('Pub/Sub', 'PSUBSCRIBE', 'PSUBSCRIBE pattern [pattern ...]', 'Subscribes to glob patterns.', 'One [psubscribe, pattern, count] array per pattern, then [pmessage, pattern, channel, payload].', 'O(N), N = patterns', 'PSUBSCRIBE news.*', false),
  c('Pub/Sub', 'UNSUBSCRIBE', 'UNSUBSCRIBE [channel ...]', 'Leaves channels (all of them with no arguments).', 'One [unsubscribe, channel, count] array per channel; [unsubscribe, nil, 0] if there was nothing to leave.', 'O(N), N = channels', 'UNSUBSCRIBE', false),
  c('Pub/Sub', 'PUNSUBSCRIBE', 'PUNSUBSCRIBE [pattern ...]', 'Leaves patterns.', 'Like UNSUBSCRIBE, per pattern.', 'O(N), N = patterns', 'PUNSUBSCRIBE', false),

  // ---------------------------------------------------------------- transactions
  c('Transactions', 'MULTI', 'MULTI', 'Starts queueing. Commands are syntax-checked and answer QUEUED; a queueing error makes EXEC abort.', 'OK.', 'O(1)', 'MULTI; INCR a; INCR a; EXEC'),
  c('Transactions', 'EXEC', 'EXEC', 'Runs the queue back to back. Single-threaded, so nothing interleaves. No rollback: a runtime error is just one element of the reply. Written to the AOF wrapped in MULTI/EXEC.', 'Array of each command\'s reply, or an EXECABORT error.', 'Sum of the queued commands', 'MULTI; SET x 1; LPUSH x 2; EXEC'),
  c('Transactions', 'DISCARD', 'DISCARD', 'Drops the queue.', 'OK.', 'O(N), N = queued commands', 'MULTI; SET y 1; DISCARD'),

  // ---------------------------------------------------------------- server
  c('Server', 'BGREWRITEAOF', 'BGREWRITEAOF', 'Starts an AOF rewrite: the keyspace is copied on the event-loop thread, then a background thread writes a compact file, appends the writes made meanwhile, fsyncs and atomically renames it.', 'Simple string, or an error if AOF is off or a rewrite is running.', 'O(N) copy on the loop thread (N = all elements), then O(N) on the rewrite thread', 'BGREWRITEAOF', false, 'Needs the real server with --appendonly yes. Section 05 shows the idea.'),
  c('Server', 'CONFIG', 'CONFIG GET pattern [pattern ...]', 'Reads configuration parameters by glob. CONFIG SET is not supported. requirepass is never returned.', 'Flat array [name, value, …].', 'O(P), P = parameters', 'CONFIG GET client-output-buffer-limit', false),
  c('Server', 'INFO', 'INFO [section]', 'Server, clients (incl. buffer high-water marks and paused clients), persistence, stats and keyspace sections.', 'Bulk string of key:value lines.', 'O(C), C = connected clients', 'INFO stats', false),
];
