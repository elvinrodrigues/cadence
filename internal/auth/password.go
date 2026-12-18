package auth

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"

	"golang.org/x/crypto/argon2"
	"golang.org/x/crypto/bcrypt"
)

const (
	// Argon2id parameters following OWASP Password Storage Cheat Sheet (19 MiB, t=2, p=1),
	// sized to stay well inside a 128 MB container memory limit under bounded concurrency.
	ArgonTime      uint32 = 2
	ArgonMemoryKiB uint32 = 19456
	ArgonThreads   uint8  = 1
	ArgonKeyLen    uint32 = 32
	ArgonSaltLen          = 16

	MinPasswordLen = 8
	MaxPasswordLen = 128

	// MaxConcurrentHashes caps simultaneous Argon2id operations so concurrent logins/signups
	// cannot exhaust the 128 MB container memory budget (~19 MiB active hashing RAM).
	MaxConcurrentHashes = 1
)

var (
	ErrPasswordTooShort   = fmt.Errorf("password must be at least %d characters", MinPasswordLen)
	ErrPasswordTooLong    = fmt.Errorf("password must be at most %d characters", MaxPasswordLen)
	ErrPasswordWhitespace = errors.New("password cannot be blank")
	ErrHashBusy           = errors.New("authentication service busy; please try again")
)

var (
	hashSem       = make(chan struct{}, MaxConcurrentHashes)
	dummyHashOnce sync.Once
	dummyHashVal  string
)

// ValidatePassword checks password length and basic sanity constraints.
func ValidatePassword(password string) error {
	if len(password) < MinPasswordLen {
		return ErrPasswordTooShort
	}
	if len(password) > MaxPasswordLen {
		return ErrPasswordTooLong
	}
	if strings.TrimSpace(password) == "" {
		return ErrPasswordWhitespace
	}
	return nil
}

func acquireHashSlot(ctx context.Context) error {
	select {
	case hashSem <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ErrHashBusy
	}
}

func releaseHashSlot() {
	<-hashSem
}

// HashPassword hashes a password using Argon2id with bounded concurrency.
func HashPassword(ctx context.Context, password string) (string, error) {
	if err := ValidatePassword(password); err != nil {
		return "", err
	}
	return hashArgon2id(ctx, password)
}

func hashArgon2id(ctx context.Context, password string) (string, error) {
	if err := acquireHashSlot(ctx); err != nil {
		return "", err
	}
	defer releaseHashSlot()

	salt := make([]byte, ArgonSaltLen)
	if _, err := rand.Read(salt); err != nil {
		return "", fmt.Errorf("generate salt: %w", err)
	}
	key := argon2.IDKey([]byte(password), salt, ArgonTime, ArgonMemoryKiB, ArgonThreads, ArgonKeyLen)
	return fmt.Sprintf(
		"$argon2id$v=%d$m=%d,t=%d,p=%d$%s$%s",
		argon2.Version,
		ArgonMemoryKiB,
		ArgonTime,
		ArgonThreads,
		base64.RawStdEncoding.EncodeToString(salt),
		base64.RawStdEncoding.EncodeToString(key),
	), nil
}

// DummyHash returns a valid Argon2id hash for constant-time unknown-username checks.
func DummyHash() string {
	dummyHashOnce.Do(func() {
		h, err := hashArgon2id(context.Background(), "cadence-unknown-user-dummy")
		if err != nil {
			// Should never happen with Background context, fallback to static valid PHC string.
			dummyHashVal = "$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
			return
		}
		dummyHashVal = h
	})
	return dummyHashVal
}

// VerifyPassword verifies a plaintext password against an Argon2id or legacy bcrypt hash.
// Returns (valid, needsRehash, err). On bcrypt match, needsRehash is always true.
func VerifyPassword(ctx context.Context, encodedHash, password string) (bool, bool, error) {
	if encodedHash == "" || len(password) > MaxPasswordLen {
		return false, false, nil
	}

	if strings.HasPrefix(encodedHash, "$argon2id$") {
		return verifyArgon2id(ctx, encodedHash, password)
	}
	if strings.HasPrefix(encodedHash, "$2a$") || strings.HasPrefix(encodedHash, "$2b$") || strings.HasPrefix(encodedHash, "$2y$") {
		if err := acquireHashSlot(ctx); err != nil {
			return false, false, err
		}
		defer releaseHashSlot()

		err := bcrypt.CompareHashAndPassword([]byte(encodedHash), []byte(password))
		if err == nil {
			return true, true, nil
		}
		if errors.Is(err, bcrypt.ErrMismatchedHashAndPassword) {
			return false, false, nil
		}
		return false, false, err
	}
	return false, false, errors.New("unsupported password hash format")
}

func verifyArgon2id(ctx context.Context, encodedHash, password string) (bool, bool, error) {
	parts := strings.Split(encodedHash, "$")
	if len(parts) != 6 || parts[1] != "argon2id" {
		return false, false, errors.New("invalid argon2id hash format")
	}

	var version int
	if _, err := fmt.Sscanf(parts[2], "v=%d", &version); err != nil || version != argon2.Version {
		return false, false, errors.New("unsupported argon2 version")
	}

	var mem uint32
	var iter uint32
	var threads uint8
	for _, kv := range strings.Split(parts[3], ",") {
		pair := strings.SplitN(kv, "=", 2)
		if len(pair) != 2 {
			return false, false, errors.New("invalid argon2id parameters")
		}
		val, err := strconv.ParseUint(pair[1], 10, 32)
		if err != nil {
			return false, false, errors.New("invalid argon2id parameter value")
		}
		switch pair[0] {
		case "m":
			mem = uint32(val)
		case "t":
			iter = uint32(val)
		case "p":
			if val > 255 {
				return false, false, errors.New("invalid argon2id threads")
			}
			threads = uint8(val)
		}
	}
	// Bound parsed parameters to protect memory and CPU against malformed stored hashes.
	if mem < 1024 || mem > 65536 || iter < 1 || iter > 10 || threads < 1 || threads > 4 {
		return false, false, errors.New("argon2id parameters out of bounds")
	}

	salt, err := base64.RawStdEncoding.DecodeString(parts[4])
	if err != nil || len(salt) < 8 || len(salt) > 64 {
		return false, false, errors.New("invalid argon2id salt")
	}
	expectedHash, err := base64.RawStdEncoding.DecodeString(parts[5])
	if err != nil || len(expectedHash) < 16 || len(expectedHash) > 128 {
		return false, false, errors.New("invalid argon2id digest")
	}

	if err := acquireHashSlot(ctx); err != nil {
		return false, false, err
	}
	defer releaseHashSlot()

	computed := argon2.IDKey([]byte(password), salt, iter, mem, threads, uint32(len(expectedHash)))
	if subtle.ConstantTimeCompare(computed, expectedHash) != 1 {
		return false, false, nil
	}
	needsRehash := mem != ArgonMemoryKiB || iter != ArgonTime || threads != ArgonThreads || uint32(len(expectedHash)) != ArgonKeyLen
	return true, needsRehash, nil
}
