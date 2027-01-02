# Credit settlement audit binding

Credit settlement retries are idempotent only when both the settled credit amount and workflow run identity match the original settlement.

Previously, a retry using the same reservation and amount but a different run ID could receive a successful boolean response. The balance was not deducted twice, but the caller could incorrectly treat a different run as the financial source of that settlement.

The migration tightens this boundary: a settled reservation replay with a different workflow run ID is rejected. Normal retries for the original run remain successful. This is an audit-integrity control, not a new charge.
