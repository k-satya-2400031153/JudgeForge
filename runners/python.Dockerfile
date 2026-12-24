FROM python:3.11-alpine

# Non-root user matching the --user 1000:1000 flag used by the worker.
RUN addgroup -g 1000 runner && adduser -D -u 1000 -G runner runner \
    && mkdir -p /work && chown runner:runner /work

COPY python-entrypoint.sh /usr/local/bin/entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/entrypoint.sh && chmod 0755 /usr/local/bin/entrypoint.sh

USER runner
WORKDIR /work
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
