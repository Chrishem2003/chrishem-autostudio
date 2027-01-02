# Execution recovery eligibility contract

## Purpose

This batch adds a deterministic, fail-closed policy for evaluating whether a previously failed durable workflow has enough evidence to be considered eligible for continuation. It is designed to prevent a future worker-resume implementation from treating a queue retry as permission to repeat external actions.

## Eligibility rules

- A fresh job has no prior run, checkpoint, or action receipts.
- A continuation requires a terminal failed run and a valid cursor bound to the exact workflow digest.
- Every action before the cursor must have a confirmed durable receipt.
- A confirmed receipt exactly at the cursor is eligible for receipt restoration after a crash between provider receipt finalization and checkpoint persistence.
- A not-attempted receipt exactly at the cursor is eligible for a safe retry.
- Claimed or uncertain receipts always require human reconciliation.
- A receipt beyond the cursor, duplicate step receipts, malformed indexes, invalid workflow digests, or changed workflows fail closed.

## Explicit non-goals

This is a policy primitive and test suite, not an activated automatic-resume feature. The queue worker does not yet load this snapshot, reuse the canonical run log, restore checkpoint outputs, or re-enter the workflow at the cursor. Do not enable unattended retry or advertise automatic recovery until those runtime paths, audit-attempt history, credit reservation/settlement reuse, and crash/concurrency tests are implemented.

A confirmed database receipt prevents the AutoStudio worker from intentionally issuing the same action again, but it does not guarantee exactly-once delivery by a provider that lacks native idempotency or outcome lookup.
