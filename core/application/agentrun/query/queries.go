package query

type ListSessionRuns struct {
	SessionID string
	Limit     int
	RunIDs    []string
}
