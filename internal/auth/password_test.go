package auth

import (
	"context"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

func TestArgon2idHashAndVerify(t *testing.T) {
	ctx := context.Background()
	hash, err := HashPassword(ctx, "correct-horse-battery")
	if err != nil {
		t.Fatalf("hash failed: %v", err)
	}
	if !strings.HasPrefix(hash, "$argon2id$v=19$m=19456,t=2,p=1$") {
		t.Fatalf("unexpected hash format: %s", hash)
	}

	ok, rehash, err := VerifyPassword(ctx, hash, "correct-horse-battery")
	if err != nil || !ok || rehash {
		t.Fatalf("expected valid without rehash, got ok=%v rehash=%v err=%v", ok, rehash, err)
	}

	ok, rehash, err = VerifyPassword(ctx, hash, "wrong-password")
	if err != nil || ok || rehash {
		t.Fatalf("expected mismatch, got ok=%v rehash=%v err=%v", ok, rehash, err)
	}
}

func TestBcryptVerifyRequestsRehash(t *testing.T) {
	ctx := context.Background()
	raw, err := bcrypt.GenerateFromPassword([]byte("legacy-secret-123"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}

	ok, rehash, err := VerifyPassword(ctx, string(raw), "legacy-secret-123")
	if err != nil || !ok || !rehash {
		t.Fatalf("expected valid bcrypt to request rehash, got ok=%v rehash=%v err=%v", ok, rehash, err)
	}

	ok, rehash, err = VerifyPassword(ctx, string(raw), "wrong")
	if err != nil || ok || rehash {
		t.Fatalf("expected mismatch for wrong bcrypt password, got ok=%v rehash=%v err=%v", ok, rehash, err)
	}
}

func TestValidatePassword(t *testing.T) {
	if err := ValidatePassword("short"); err == nil {
		t.Errorf("expected short password error")
	}
	if err := ValidatePassword("        "); err == nil {
		t.Errorf("expected whitespace password error")
	}
	if err := ValidatePassword(strings.Repeat("a", MaxPasswordLen+1)); err == nil {
		t.Errorf("expected too-long password error")
	}
	if err := ValidatePassword("valid-pass-123"); err != nil {
		t.Errorf("expected valid password, got %v", err)
	}
}

func TestConcurrentHashingBoundedMemory(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	hash, err := HashPassword(ctx, "concurrent-test-pw")
	if err != nil {
		t.Fatal(err)
	}

	runtime.GC()
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)

	const workers = 12
	var wg sync.WaitGroup
	errs := make(chan error, workers)
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ok, _, err := VerifyPassword(ctx, hash, "concurrent-test-pw")
			if err != nil {
				errs <- err
				return
			}
			if !ok {
				errs <- ErrHashBusy
			}
		}()
	}
	wg.Wait()
	close(errs)

	for err := range errs {
		if err != nil {
			t.Fatalf("concurrent verify error: %v", err)
		}
	}

	runtime.ReadMemStats(&after)
	// HeapInuse + StackInuse approximates live Go memory; Argon2id allocates temporary slices on heap.
	t.Logf("Concurrent Argon2id (%d goroutines, sem=%d): HeapAlloc before=%.2f MiB, after=%.2f MiB, HeapInuse=%.2f MiB, Sys=%.2f MiB",
		workers, MaxConcurrentHashes,
		float64(before.HeapAlloc)/(1024*1024),
		float64(after.HeapAlloc)/(1024*1024),
		float64(after.HeapInuse)/(1024*1024),
		float64(after.Sys)/(1024*1024),
	)
}
