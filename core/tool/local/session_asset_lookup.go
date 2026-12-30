package local

import (
	"context"
	"errors"
	"strings"

	"myai/core/port/files"
	toolruntime "myai/core/tool/runtimecontext"
)

// lookupExecutionSessionAsset lets a subagent reuse an attachment from its
// direct parent session. The parent lookup remains session-scoped, so knowing
// an asset ID alone never grants access to another conversation's files.
func lookupExecutionSessionAsset(ctx context.Context, lookup files.SessionAssetLookup, sessionID, assetID string) (files.Asset, error) {
	if lookup == nil {
		return files.Asset{}, files.ErrSessionAssetUnavailable
	}
	asset, err := lookup(ctx, sessionID, assetID)
	if err == nil && asset.AssetID == assetID {
		return asset, nil
	}
	if ctx.Err() != nil {
		return files.Asset{}, ctx.Err()
	}
	execution, ok := toolruntime.CurrentExecution(ctx)
	parentID := strings.TrimSpace(execution.ParentSessionID)
	if !ok || !execution.IsSubagent || parentID == "" || parentID == sessionID || !errors.Is(err, files.ErrSessionAssetUnavailable) {
		return files.Asset{}, files.ErrSessionAssetUnavailable
	}
	parentAsset, parentErr := lookup(ctx, parentID, assetID)
	if parentErr != nil || parentAsset.AssetID != assetID {
		if ctx.Err() != nil {
			return files.Asset{}, ctx.Err()
		}
		return files.Asset{}, files.ErrSessionAssetUnavailable
	}
	return parentAsset, nil
}
