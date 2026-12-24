from typing import Annotated, Literal

from pydantic import Field, StrictBool

from .base import CloudModel

Amount = Annotated[str, Field(strict=True, pattern=r"^-?[0-9]+(?:\.[0-9]+)?$")]


class LegacyBillingBalance(CloudModel):
    """Older pins return the workspace ledger only."""

    balance: Amount
    granted_balance: Amount
    is_post_paid: StrictBool
    outstanding_amount: Amount
    tier: str


class BillingBalanceSnapshot(CloudModel):
    """A null balance is unavailable, not zero. read_at is the UTC snapshot time."""

    balance: Amount | None
    balance_status: Literal["available", "unavailable"]
    balance_mode: Literal["standard", "one_balance"]
    currency: Literal["USD"]
    workspace_balance: Amount
    granted_balance: Amount
    billing_mode: Literal["prepaid", "prepaid_auto_topup", "post_paid"]
    outstanding_debt: Amount | None
    unbilled_amount: Amount | None
    tier: str
    is_stale: StrictBool
    read_at: str


BillingBalance = BillingBalanceSnapshot | LegacyBillingBalance
