package authorization

import "time"

const (
	RoleAdmin  = "admin"
	RoleDevice = "device"
)

type ClientAuthorization struct {
	ID         string
	TokenHash  string
	Role       string
	IssuedBy   string
	UserID     string
	DeviceID   string
	ClientName string
	RemoteAddr string
	CreatedAt  time.Time
	LastSeenAt time.Time
	ExpiresAt  time.Time
	RevokedAt  *time.Time
}

func (a ClientAuthorization) EffectiveRole() string {
	if a.Role == "" {
		return RoleAdmin // Legacy authorizations predate roles and retain management access.
	}
	return a.Role
}

func (a ClientAuthorization) ActiveAt(now time.Time) bool {
	if a.RevokedAt != nil {
		return false
	}
	return a.ExpiresAt.IsZero() || a.ExpiresAt.After(now)
}
