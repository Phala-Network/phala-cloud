package phala

import (
	"context"
	"errors"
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
	OutstandingDebt  *string `json:"outstanding_debt,omitempty"`
	UnbilledAmount   *string `json:"unbilled_amount,omitempty"`
	IsStale          *bool   `json:"is_stale,omitempty"`
	ReadAt           *string `json:"read_at,omitempty"`
}

// GetBillingBalance reads the current workspace balance with usage:read.
// It uses the client's configured API version.
func (c *Client) GetBillingBalance(ctx context.Context) (*BillingBalance, error) {
	var result BillingBalance
	if err := c.getJSON(ctx, "/billing/balance", &result); err != nil {
		return nil, err
	}
	unavailable := result.BalanceStatus != nil && *result.BalanceStatus == "unavailable"
	missingBalance := result.Balance == nil || *result.Balance == ""
	if result.GrantedBalance == "" || result.Tier == "" || (!unavailable && missingBalance) {
		return nil, errors.New("phala: incomplete billing balance response")
	}
	return &result, nil
}
