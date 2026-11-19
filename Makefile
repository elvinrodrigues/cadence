.PHONY: run test db-up db-down build clean hash

run:
	go run ./cmd/server

test:
	go test -v ./...

db-up:
	docker compose up -d postgres

db-down:
	docker compose down

build:
	go build -o bin/cadence ./cmd/server

clean:
	rm -rf bin/

hash:
	go run ./cmd/hash/main.go
