# Nightly PostgreSQL backups for DonLoft (see deploy/backup/backup.sh).
FROM rclone/rclone:1.76.1 AS rclone

FROM postgres:16
# For the copies outside this server (deploy/backup/offsite.sh).
COPY --from=rclone /usr/local/bin/rclone /usr/local/bin/rclone
COPY backup.sh offsite.sh /usr/local/bin/
RUN chmod 0755 /usr/local/bin/backup.sh /usr/local/bin/offsite.sh
ENTRYPOINT ["/usr/local/bin/backup.sh"]
CMD ["loop"]
HEALTHCHECK --interval=5m --start-period=10m CMD /usr/local/bin/backup.sh fresh
