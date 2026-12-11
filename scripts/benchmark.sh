#!/usr/bin/env bash
# Benchmarks redis-clone against real Redis with redis-benchmark, all inside Docker.
#
# Both servers run as containers on the same user-defined Docker network, and redis-benchmark
# runs in a third container on that network, so both see exactly the same network path.
#
# Usage: scripts/benchmark.sh [requests] [label]
#   requests  requests per test without pipelining (default 200000); pipelined runs use 25x
#   label     name for the result files in bench/results (default "run")
#   JAR=path  jar to benchmark (default target/redis-clone.jar)
#   CLONE_ARGS extra server options (default: --bind 0.0.0.0 --protected-mode no)
# Requires: Docker, and the jar (mvn package).
set -euo pipefail

N=${1:-200000}
LABEL=${2:-run}
CLIENTS=50
THREADS=${THREADS:-4}   # redis-benchmark threads: a single thread saturates before the servers do
TESTS="ping_inline,ping_mbulk,set,get,incr,lpush,rpush,lpop,rpop,sadd,hset,lrange_100,mset"
REDIS_IMAGE=redis:7.4
JAVA_IMAGE=eclipse-temurin:21-jre
NET=redisclone-bench
OUT=bench/results
JAVA_OPTS=${JAVA_OPTS:-"-Xms1g -Xmx1g"}
JAR=${JAR:-target/redis-clone.jar}
# The benchmark connects from another container, so the clone must listen on all interfaces and
# accept non-loopback clients. Safe here: the bench network is private to this Docker host.
# (Jars built before protected mode existed don't know the flag: run them with CLONE_ARGS="".)
CLONE_ARGS=${CLONE_ARGS---bind 0.0.0.0 --protected-mode no}
PIPELINE_MULT=25

cd "$(dirname "$0")/.."
mkdir -p "$OUT"
[ -f "$JAR" ] || { echo "$JAR missing: run mvn package first" >&2; exit 1; }

cleanup() { docker rm -f bench-redis bench-clone >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup
docker network create "$NET" >/dev/null 2>&1 || true

echo "Starting real Redis ($REDIS_IMAGE) and redis-clone ($JAVA_IMAGE)..."
docker run -d --name bench-redis --network "$NET" "$REDIS_IMAGE" redis-server --save '' --appendonly no >/dev/null
docker create --name bench-clone --network "$NET" "$JAVA_IMAGE" \
    sh -c "java $JAVA_OPTS -jar /app/redis-clone.jar --port 6379 $CLONE_ARGS" >/dev/null
docker cp "$JAR" bench-clone:/app/redis-clone.jar >/dev/null 2>&1 || {
    # older docker cp can't create the parent directory: fall back to the root
    docker rm -f bench-clone >/dev/null
    docker create --name bench-clone --network "$NET" "$JAVA_IMAGE" \
        sh -c "java $JAVA_OPTS -jar /redis-clone.jar --port 6379 $CLONE_ARGS" >/dev/null
    docker cp "$JAR" bench-clone:/redis-clone.jar >/dev/null
}
docker start bench-clone >/dev/null

cli() { docker run --rm --network "$NET" "$REDIS_IMAGE" redis-cli "$@"; }
for host in bench-redis bench-clone; do
    for _ in $(seq 1 60); do
        [ "$(cli -h "$host" ping 2>/dev/null)" = "PONG" ] && break
        sleep 1
    done
done

bench() { # host pipeline
    # Unpipelined runs are round-trip bound: extra benchmark threads only add latency there.
    # Pipelined runs need several threads and 10x more requests, or a single benchmark thread
    # saturates first. Runs must also last several seconds: with --threads, redis-benchmark
    # measures elapsed time in 250 ms steps.
    local n=$N threads=1
    if [ "$2" -gt 1 ]; then n=$((N * PIPELINE_MULT)); threads=$THREADS; fi
    docker run --rm --network "$NET" "$REDIS_IMAGE" \
        redis-benchmark -h "$1" -n "$n" -c "$CLIENTS" -P "$2" --threads "$threads" -t "$TESTS" --csv 2>/dev/null
}

# The JVM interprets bytecode first and compiles hot paths with the JIT, so give the clone a
# warm-up pass before measuring (real Redis is native code and doesn't need one).
echo "Warming up the JVM..."
bench bench-clone 1 >/dev/null
bench bench-clone 16 >/dev/null

for P in 1 16; do
    for target in redis:bench-redis clone:bench-clone; do
        name=${target%%:*}; host=${target#*:}
        echo "Benchmarking $name (pipeline $P)..."
        bench "$host" "$P" > "$OUT/${LABEL}-${name}-P${P}.csv"
    done
done

# Markdown table: requests/sec and p50 latency, clone as % of Redis.
table() { # pipeline
    echo "| Test | Redis rps | redis-clone rps | clone / Redis | Redis p50 ms | clone p50 ms |"
    echo "|---|---:|---:|---:|---:|---:|"
    paste -d, "$OUT/${LABEL}-redis-P$1.csv" "$OUT/${LABEL}-clone-P$1.csv" | tail -n +2 | tr -d '"' |
        awk -F, '{ printf "| %s | %\047.0f | %\047.0f | %.0f%% | %.3f | %.3f |\n", $1, $2, $10, 100*$10/$2, $5, $13 }'
}
{
    echo "### No pipelining: $CLIENTS clients, 1 benchmark thread, $N requests per test"
    echo
    table 1
    echo
    echo "### Pipeline depth 16: $CLIENTS clients, $THREADS benchmark threads, $((N * PIPELINE_MULT)) requests per test"
    echo
    table 16
} | tee "$OUT/${LABEL}-summary.md"
