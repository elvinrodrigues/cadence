package repository

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"cadence/internal/models"
)

var (
	ErrInviteInvalid  = errors.New("invitation is invalid")
	ErrInviteExpired  = errors.New("invitation has expired")
	ErrInviteConsumed = errors.New("invitation has already been used")
	ErrInviteRevoked  = errors.New("invitation has been revoked")
)

type InviteRepository struct {
	pool *pgxpool.Pool
}

func NewInviteRepository(pool *pgxpool.Pool) *InviteRepository {
	return &InviteRepository{pool: pool}
}

// CreateAccountInvite stores a hashed single-use account invitation.
func (r *InviteRepository) CreateAccountInvite(
	ctx context.Context,
	tokenHash string,
	username *string,
	displayName string,
	copyFromUserID, createdByUserID *int64,
	ttl time.Duration,
) (*models.Invitation, error) {
	expiresAt := time.Now().UTC().Add(ttl)
	var inv models.Invitation
	err := r.pool.QueryRow(ctx, `
		INSERT INTO invitations (token_hash, username, display_name, copy_from_user_id, created_by_user_id, expires_at)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, username, display_name, copy_from_user_id, created_by_user_id, expires_at, consumed_at, created_at
	`, tokenHash, username, displayName, copyFromUserID, createdByUserID, expiresAt).Scan(
		&inv.ID, &inv.Username, &inv.DisplayName, &inv.CopyFromUserID, &inv.CreatedByUserID, &inv.ExpiresAt, &inv.ConsumedAt, &inv.CreatedAt,
	)
	if err != nil {
		return nil, fmt.Errorf("failed to create invitation: %w", err)
	}
	return &inv, nil
}

// InspectAccountInvite checks that an account invitation exists, is unconsumed, and is unexpired.
func (r *InviteRepository) InspectAccountInvite(ctx context.Context, tokenHash string) (*models.Invitation, error) {
	var inv models.Invitation
	err := r.pool.QueryRow(ctx, `
		SELECT id, username, display_name, copy_from_user_id, expires_at, consumed_at, created_at
		FROM invitations
		WHERE token_hash = $1
	`, tokenHash).Scan(
		&inv.ID, &inv.Username, &inv.DisplayName, &inv.CopyFromUserID, &inv.ExpiresAt, &inv.ConsumedAt, &inv.CreatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrInviteInvalid
		}
		return nil, fmt.Errorf("failed to inspect invitation: %w", err)
	}
	if inv.ConsumedAt != nil {
		return nil, ErrInviteConsumed
	}
	if !time.Now().UTC().Before(inv.ExpiresAt) {
		return nil, ErrInviteExpired
	}
	return &inv, nil
}

// ConsumeAndCreateUser atomically validates and consumes an invitation and creates the new user.
// If username is already taken, the transaction rolls back without consuming the invitation.
func (r *InviteRepository) ConsumeAndCreateUser(
	ctx context.Context,
	tokenHash, username, displayName, passwordHash string,
) (*models.User, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)

	var inv models.Invitation
	err = tx.QueryRow(ctx, `
		SELECT id, username, display_name, copy_from_user_id, expires_at, consumed_at
		FROM invitations
		WHERE token_hash = $1
		FOR UPDATE
	`, tokenHash).Scan(
		&inv.ID, &inv.Username, &inv.DisplayName, &inv.CopyFromUserID, &inv.ExpiresAt, &inv.ConsumedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrInviteInvalid
		}
		return nil, fmt.Errorf("failed to lock invitation: %w", err)
	}
	if inv.ConsumedAt != nil {
		return nil, ErrInviteConsumed
	}
	if !time.Now().UTC().Before(inv.ExpiresAt) {
		return nil, ErrInviteExpired
	}

	if inv.Username != nil && *inv.Username != "" {
		username = *inv.Username
	}
	if displayName == "" && inv.DisplayName != "" {
		displayName = inv.DisplayName
	}

	u, err := scanUser(tx.QueryRow(ctx,
		`INSERT INTO users (username, display_name, password_hash) VALUES ($1, $2, $3)
		 RETURNING `+userColumns,
		username, displayName, passwordHash,
	))
	if err != nil {
		if isUniqueViolation(err) {
			return nil, ErrUsernameTaken
		}
		return nil, err
	}

	if inv.CopyFromUserID != nil && *inv.CopyFromUserID != 0 {
		if err := copyUserResources(ctx, tx, u.ID, *inv.CopyFromUserID); err != nil {
			return nil, err
		}
	} else {
		if err := seedDefaultUserResources(ctx, tx, u.ID); err != nil {
			return nil, err
		}
	}

	if _, err := tx.Exec(ctx, `
		UPDATE invitations
		SET consumed_at = NOW(), consumed_by_user_id = $1
		WHERE id = $2
	`, u.ID, inv.ID); err != nil {
		return nil, fmt.Errorf("failed to mark invitation consumed: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("failed to commit registration: %w", err)
	}
	return u, nil
}

// PartnerInvitePreview describes an active partner invitation for consent display.
type PartnerInvitePreview struct {
	ID                 int64     `json:"id"`
	InviterID          int64     `json:"inviter_id"`
	InviterUsername    string    `json:"inviter_username"`
	InviterDisplayName string    `json:"inviter_display_name"`
	ExpiresAt          time.Time `json:"expires_at"`
}

// CreatePartnerInvite creates a single-use expiring partner invitation if the user has no current partner.
func (r *InviteRepository) CreatePartnerInvite(ctx context.Context, tokenHash string, inviterID int64, ttl time.Duration) (*models.PartnerInvitation, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)

	var partnerID *int64
	if err := tx.QueryRow(ctx, `SELECT partner_id FROM users WHERE id = $1 FOR UPDATE`, inviterID).Scan(&partnerID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("failed to check partner state: %w", err)
	}
	if partnerID != nil {
		return nil, ErrAlreadyHasPartner
	}

	expiresAt := time.Now().UTC().Add(ttl)
	var inv models.PartnerInvitation
	err = tx.QueryRow(ctx, `
		INSERT INTO partner_invitations (token_hash, inviter_user_id, expires_at)
		VALUES ($1, $2, $3)
		RETURNING id, inviter_user_id, expires_at, created_at
	`, tokenHash, inviterID, expiresAt).Scan(&inv.ID, &inv.InviterUserID, &inv.ExpiresAt, &inv.CreatedAt)
	if err != nil {
		return nil, fmt.Errorf("failed to create partner invitation: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("failed to commit partner invitation: %w", err)
	}
	return &inv, nil
}

// ListPendingPartnerInvites returns active (pending, unrevoked, unexpired) invitations created by inviterID.
func (r *InviteRepository) ListPendingPartnerInvites(ctx context.Context, inviterID int64) ([]models.PartnerInvitation, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id, inviter_user_id, expires_at, created_at
		FROM partner_invitations
		WHERE inviter_user_id = $1
		  AND accepted_at IS NULL
		  AND declined_at IS NULL
		  AND revoked_at IS NULL
		  AND expires_at > NOW()
		ORDER BY created_at DESC
	`, inviterID)
	if err != nil {
		return nil, fmt.Errorf("failed to list partner invitations: %w", err)
	}
	defer rows.Close()

	var out []models.PartnerInvitation
	for rows.Next() {
		var inv models.PartnerInvitation
		if err := rows.Scan(&inv.ID, &inv.InviterUserID, &inv.ExpiresAt, &inv.CreatedAt); err != nil {
			return nil, fmt.Errorf("failed to scan partner invitation: %w", err)
		}
		out = append(out, inv)
	}
	return out, rows.Err()
}

// RevokePartnerInvite revokes a pending partner invitation owned by inviterID.
func (r *InviteRepository) RevokePartnerInvite(ctx context.Context, inviteID, inviterID int64) error {
	tag, err := r.pool.Exec(ctx, `
		UPDATE partner_invitations
		SET revoked_at = NOW()
		WHERE id = $1
		  AND inviter_user_id = $2
		  AND accepted_at IS NULL
		  AND declined_at IS NULL
		  AND revoked_at IS NULL
	`, inviteID, inviterID)
	if err != nil {
		return fmt.Errorf("failed to revoke partner invitation: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func validatePartnerInviteState(expiresAt time.Time, acceptedAt, declinedAt, revokedAt *time.Time) error {
	if revokedAt != nil {
		return ErrInviteRevoked
	}
	if acceptedAt != nil || declinedAt != nil {
		return ErrInviteConsumed
	}
	if !time.Now().UTC().Before(expiresAt) {
		return ErrInviteExpired
	}
	return nil
}

// InspectPartnerInvite returns non-sensitive inviter details for an active partner invitation.
func (r *InviteRepository) InspectPartnerInvite(ctx context.Context, tokenHash string) (*PartnerInvitePreview, error) {
	var p PartnerInvitePreview
	var acceptedAt, declinedAt, revokedAt *time.Time
	var inviterPartnerID *int64
	err := r.pool.QueryRow(ctx, `
		SELECT pi.id, pi.inviter_user_id, u.username, u.display_name, u.partner_id,
		       pi.expires_at, pi.accepted_at, pi.declined_at, pi.revoked_at
		FROM partner_invitations pi
		JOIN users u ON u.id = pi.inviter_user_id
		WHERE pi.token_hash = $1
	`, tokenHash).Scan(
		&p.ID, &p.InviterID, &p.InviterUsername, &p.InviterDisplayName, &inviterPartnerID,
		&p.ExpiresAt, &acceptedAt, &declinedAt, &revokedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrInviteInvalid
		}
		return nil, fmt.Errorf("failed to inspect partner invitation: %w", err)
	}
	if err := validatePartnerInviteState(p.ExpiresAt, acceptedAt, declinedAt, revokedAt); err != nil {
		return nil, err
	}
	if inviterPartnerID != nil {
		return nil, ErrAlreadyHasPartner
	}
	return &p, nil
}

// AcceptPartnerInvite atomically verifies consent conditions and links inviter and acceptor as partners.
func (r *InviteRepository) AcceptPartnerInvite(ctx context.Context, tokenHash string, acceptorID int64) (*models.User, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)

	var invID, inviterID int64
	var expiresAt time.Time
	var acceptedAt, declinedAt, revokedAt *time.Time
	err = tx.QueryRow(ctx, `
		SELECT id, inviter_user_id, expires_at, accepted_at, declined_at, revoked_at
		FROM partner_invitations
		WHERE token_hash = $1
		FOR UPDATE
	`, tokenHash).Scan(&invID, &inviterID, &expiresAt, &acceptedAt, &declinedAt, &revokedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrInviteInvalid
		}
		return nil, fmt.Errorf("failed to lock partner invitation: %w", err)
	}
	if err := validatePartnerInviteState(expiresAt, acceptedAt, declinedAt, revokedAt); err != nil {
		return nil, err
	}
	if inviterID == acceptorID {
		return nil, ErrSelfLink
	}

	rows, err := tx.Query(ctx, `
		SELECT `+userColumns+`
		FROM users
		WHERE id IN ($1, $2)
		ORDER BY id
		FOR UPDATE
	`, inviterID, acceptorID)
	if err != nil {
		return nil, fmt.Errorf("failed to lock users: %w", err)
	}
	var inviter, acceptor *models.User
	for rows.Next() {
		var u models.User
		if err := rows.Scan(&u.ID, &u.Username, &u.DisplayName, &u.PasswordHash, &u.PartnerID, &u.IsDemo, &u.DemoExpiresAt, &u.CreatedAt); err != nil {
			rows.Close()
			return nil, fmt.Errorf("failed to scan user: %w", err)
		}
		if u.ID == inviterID {
			inviter = &u
		} else if u.ID == acceptorID {
			acceptor = &u
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if inviter == nil || acceptor == nil {
		return nil, ErrNotFound
	}
	if inviter.PartnerID != nil || acceptor.PartnerID != nil {
		return nil, ErrAlreadyHasPartner
	}

	if _, err := tx.Exec(ctx, `
		UPDATE partner_invitations
		SET accepted_at = NOW(), accepted_by_user_id = $1
		WHERE id = $2
	`, acceptorID, invID); err != nil {
		return nil, fmt.Errorf("failed to accept partner invitation: %w", err)
	}

	if _, err := tx.Exec(ctx, `
		UPDATE users
		SET partner_id = CASE id WHEN $1 THEN $2::bigint ELSE $1::bigint END,
		    updated_at = NOW()
		WHERE id IN ($1, $2)
	`, inviterID, acceptorID); err != nil {
		return nil, fmt.Errorf("failed to link partners: %w", err)
	}

	// Revoke any other pending partner invitations from either user so stale links cannot remain.
	if _, err := tx.Exec(ctx, `
		UPDATE partner_invitations
		SET revoked_at = NOW()
		WHERE inviter_user_id IN ($1, $2)
		  AND id <> $3
		  AND accepted_at IS NULL
		  AND declined_at IS NULL
		  AND revoked_at IS NULL
	`, inviterID, acceptorID, invID); err != nil {
		return nil, fmt.Errorf("failed to revoke stale partner invitations: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("failed to commit partner link: %w", err)
	}
	inviter.PartnerID = &acceptorID
	return inviter, nil
}

// DeclinePartnerInvite marks a partner invitation as declined so it cannot be reused.
func (r *InviteRepository) DeclinePartnerInvite(ctx context.Context, tokenHash string, actorID int64) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("failed to begin: %w", err)
	}
	defer tx.Rollback(ctx)

	var invID, inviterID int64
	var expiresAt time.Time
	var acceptedAt, declinedAt, revokedAt *time.Time
	err = tx.QueryRow(ctx, `
		SELECT id, inviter_user_id, expires_at, accepted_at, declined_at, revoked_at
		FROM partner_invitations
		WHERE token_hash = $1
		FOR UPDATE
	`, tokenHash).Scan(&invID, &inviterID, &expiresAt, &acceptedAt, &declinedAt, &revokedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrInviteInvalid
		}
		return fmt.Errorf("failed to lock partner invitation: %w", err)
	}
	if err := validatePartnerInviteState(expiresAt, acceptedAt, declinedAt, revokedAt); err != nil {
		return err
	}
	if inviterID == actorID {
		return ErrSelfLink
	}

	if _, err := tx.Exec(ctx, `
		UPDATE partner_invitations
		SET declined_at = NOW(), declined_by_user_id = $1
		WHERE id = $2
	`, actorID, invID); err != nil {
		return fmt.Errorf("failed to decline partner invitation: %w", err)
	}

	return tx.Commit(ctx)
}
