FROM eclipse-temurin:21-jdk-alpine

RUN addgroup -g 1000 runner && adduser -D -u 1000 -G runner runner \
    && mkdir -p /work && chown runner:runner /work

COPY java-entrypoint.sh /usr/local/bin/entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/entrypoint.sh && chmod 0755 /usr/local/bin/entrypoint.sh

USER runner
WORKDIR /work
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
