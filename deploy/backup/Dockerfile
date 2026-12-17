# Nightly PostgreSQL backups for DonLoft (see deploy/backup/backup.sh).
FROM postgres:16
COPY backup.sh /usr/local/bin/backup.sh
RUN chmod 0755 /usr/local/bin/backup.sh
ENTRYPOINT ["/usr/local/bin/backup.sh"]
CMD ["loop"]
HEALTHCHECK --interval=5m --start-period=10m CMD /usr/local/bin/backup.sh fresh
