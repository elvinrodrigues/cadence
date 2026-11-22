.PHONY: run test db-up db-down build clean hash backup web-dev web-build deploy

run:
	@if [ ! -d "frontend/out" ]; then echo "Hint: frontend/out does not exist. Run 'make web-build' or build the frontend to serve static assets."; fi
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

backup:
	./scripts/backup.sh

web-dev:
	cd frontend && npm run dev

web-build:
	cd frontend && npm ci && npm run build

deploy:
	./scripts/deploy-vps.sh
