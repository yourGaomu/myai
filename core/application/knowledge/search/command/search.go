package command

type Search struct {
	Text             string
	KnowledgeBaseIDs []string
	CategoryIDs      []string
	TopK             int
	Strict           bool
	// SessionKnowledgeBaseIDs is supplied by MyAI from the session settings.
	SessionKnowledgeBaseIDs []string
}
