FROM golang:alpine AS builder

WORKDIR /app

COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -mod=vendor -ldflags="-w -s" -o /bin/cadence ./cmd/server

FROM alpine:3.20

WORKDIR /app

COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=builder /bin/cadence /app/cadence
COPY --from=builder /app/web /app/web

EXPOSE 8080

ENTRYPOINT ["/app/cadence"]
