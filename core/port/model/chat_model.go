package model

import (
	"context"

	domainmodel "myai/core/domain/model"
)

type ChatModelPort interface {
	Generate(ctx context.Context, request GenerateRequest) (ChatResult, error)
}

// ImageInputSupport is true only when both the configured remote model profile
// declares image input and its adapter has a verified wire mapping.
type ImageInputSupport interface {
	SupportsImageInput() bool
}

// CapabilitiesProvider exposes the normalized model profile selected at
// creation time. It is separate from ImageInputSupport so future modalities
// can be routed without changing the ChatModelPort interface again.
type CapabilitiesProvider interface {
	Capabilities() domainmodel.ModelCapabilities
}
