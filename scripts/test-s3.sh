#!/usr/bin/env bash
# Starts a throwaway S3-compatible server on port 7070 for tests (keys: test / testsecret).
set -euo pipefail
docker run -d --name donloft-test-s3 -p 127.0.0.1:7070:7070 --tmpfs /data --tmpfs /versions \
  -e ROOT_ACCESS_KEY=test -e ROOT_SECRET_KEY=testsecret \
  versity/versitygw:v1.12.0 --quiet --port :7070 posix --sidecar /versions/meta --versioning-dir /versions/old /data
for _ in $(seq 30); do
  # Any HTTP answer means it is up; an unsigned request is refused.
  curl -s -o /dev/null http://127.0.0.1:7070/ && exit 0
  sleep 1
done
docker logs donloft-test-s3
exit 1
