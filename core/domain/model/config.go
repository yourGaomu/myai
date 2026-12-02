package model

import (
	"myai/core/domain/generation"
	"time"
)

type Config struct {
	ID                        string
	Name                      string
	Provider                  string
	Protocol                  Protocol
	AuthType                  AuthType
	BaseURL                   string
	APIKey                    string
	ModelName                 string
	Enabled                   bool
	IsDefault                 bool
	ContextWindowTokens       int
	MaxOutputTokens           int
	Capabilities              ModelCapabilities
	CreatedAt                 time.Time
	UpdatedAt                 time.Time
	DefaultGenerationSettings generation.Settings
}
