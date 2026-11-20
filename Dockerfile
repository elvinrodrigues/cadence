FROM node:24-alpine AS web

WORKDIR /web

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./
RUN npm run build

FROM golang:1.27-alpine AS builder

WORKDIR /app

RUN apk add --no-cache ca-certificates tzdata

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-w -s" -o /bin/cadence ./cmd/server

FROM alpine:3.22

RUN apk add --no-cache ca-certificates tzdata && \
    adduser -D -H -u 10001 cadence

WORKDIR /app

COPY --from=builder /bin/cadence /app/cadence
COPY --from=web /web/out /app/web

USER cadence

ENV WEB_DIR=/app/web

EXPOSE 8080

ENTRYPOINT ["/app/cadence"]
