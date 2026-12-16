package relay

import (
	"net"
	"strings"

	domainauthorization "myai/core/domain/authorization"
	"sync"
	"time"
)

const (
	bindingCodeTTL    = 5 * time.Minute
	pairingInviteTTL  = 5 * time.Minute
	pairRateWindow    = time.Minute
	pairIPLimit       = 10
	pairGlobalLimit   = 100
	pairIPBucketLimit = 4096
)

type bindingEntry struct {
	AgentKey  agentIdentity
	ExpiresAt time.Time
	Consumed  bool
}

type pairingInviteEntry struct {
	AgentKey  agentIdentity
	IssuedBy  string
	Role      string
	ExpiresAt time.Time
	Consumed  bool
}

type pairRateBucket struct {
	StartedAt time.Time
	Count     int
}

type pairRateLimiter struct {
	mu     sync.Mutex
	global pairRateBucket
	ips    map[string]pairRateBucket
}

// Use the TCP peer's IP; untrusted forwarding headers cannot change the bucket.
func (l *pairRateLimiter) allow(remoteAddr string, now time.Time) bool {
	ip, _, err := net.SplitHostPort(remoteAddr)
	if err != nil {
		ip = strings.Trim(remoteAddr, "[]")
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.ips == nil {
		l.ips = make(map[string]pairRateBucket)
	}
	if now.Sub(l.global.StartedAt) >= pairRateWindow {
		l.global = pairRateBucket{StartedAt: now}
		for key, bucket := range l.ips {
			if now.Sub(bucket.StartedAt) >= pairRateWindow {
				delete(l.ips, key)
			}
		}
	}
	if l.global.Count >= pairGlobalLimit {
		return false
	}
	l.global.Count++
	bucket, exists := l.ips[ip]
	if !exists && len(l.ips) >= pairIPBucketLimit {
		return false
	}
	if now.Sub(bucket.StartedAt) >= pairRateWindow {
		bucket = pairRateBucket{StartedAt: now}
	}
	if bucket.Count >= pairIPLimit {
		return false
	}
	bucket.Count++
	l.ips[ip] = bucket
	return true
}

// consumePairingCode atomically claims either a bootstrap code or an admin-issued invite.
func (s *Server) consumePairingCode(code string) (*agentEntry, string, string) {
	if code == "" {
		return nil, "", ""
	}
	key := clientTokenHash(code)
	s.agentLock.Lock()
	defer s.agentLock.Unlock()
	if invite := s.pairingInvites[key]; invite != nil {
		if invite.Consumed || !time.Now().Before(invite.ExpiresAt) {
			return nil, "", ""
		}
		agent := s.agents[invite.AgentKey]
		if agent == nil {
			return nil, "", ""
		}
		invite.Consumed = true
		copy := *agent
		return &copy, invite.Role, invite.IssuedBy
	}
	binding := s.bindings[key]
	if binding == nil || binding.Consumed || !time.Now().Before(binding.ExpiresAt) {
		return nil, "", ""
	}
	agent := s.agents[binding.AgentKey]
	if agent == nil || agent.BindCodeHash != clientTokenHash(code) {
		return nil, "", ""
	}
	binding.Consumed = true
	copy := *agent
	return &copy, domainauthorization.RoleAdmin, ""
}

// Claim before issuing a durable token. Only one concurrent request can win.
func (s *Server) consumeBindingCode(code string) *agentEntry {
	agent, role, _ := s.consumePairingCode(code)
	if role != domainauthorization.RoleAdmin {
		return nil
	}
	return agent
}
