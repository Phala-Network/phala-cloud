package phala

import (
	"context"
	"encoding/json"
	"fmt"
)

// BillingBalance keeps amounts as exact decimal strings. On legacy pins,
// Balance is the workspace ledger and BalanceStatus is nil. On snapshot
// versions, a nil Balance means unavailable, never zero.
type BillingBalance struct {
	Balance        *string `json:"balance"`
	GrantedBalance string  `json:"granted_balance"`
	Tier           string  `json:"tier"`

	// Legacy ledger fields.
	IsPostPaid        *bool   `json:"is_post_paid,omitempty"`
	OutstandingAmount *string `json:"outstanding_amount,omitempty"`

	// Snapshot fields. ReadAt is the UTC time the snapshot was generated.
	BalanceStatus    *string `json:"balance_status,omitempty"`
	BalanceMode      *string `json:"balance_mode,omitempty"`
	Currency         *string `json:"currency,omitempty"`
	WorkspaceBalance *string `json:"workspace_balance,omitempty"`
	BillingMode      *string `json:"billing_mode,omitempty"`
	OutstandingDebt  *string `json:"outstanding_debt"`
	UnbilledAmount   *string `json:"unbilled_amount"`
	IsStale          *bool   `json:"is_stale,omitempty"`
	ReadAt           *string `json:"read_at,omitempty"`
}

// GetBillingBalance reads the current workspace balance with usage:read.
// It uses the client's configured API version.
func (c *Client) GetBillingBalance(ctx context.Context) (*BillingBalance, error) {
	var raw json.RawMessage
	if err := c.getJSON(ctx, "/billing/balance", &raw); err != nil {
		return nil, err
	}
	var result BillingBalance
	if err := json.Unmarshal(raw, &result); err != nil {
		return nil, err
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return nil, err
	}
	if result.GrantedBalance == "" || result.Tier == "" || fields["balance"] == nil {
		return nil, fmt.Errorf("incomplete billing balance")
	}
	if result.BalanceStatus == nil {
		if result.Balance == nil || result.IsPostPaid == nil || result.OutstandingAmount == nil {
			return nil, fmt.Errorf("incomplete legacy billing balance")
		}
	} else if result.BalanceMode == nil || result.Currency == nil || result.WorkspaceBalance == nil ||
		result.BillingMode == nil || result.IsStale == nil || result.ReadAt == nil ||
		fields["outstanding_debt"] == nil || fields["unbilled_amount"] == nil {
		return nil, fmt.Errorf("incomplete billing balance snapshot")
	}
	return &result, nil
}
