# Catalogue Cold Open Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Establish a reproducible offline time-to-search baseline before speeding up the catalogue.
**Architecture:** Generate the synthetic data before timing, seed storage once, then reopen with fresh runtime instances and a loader that rejects any access. Measure on a macOS CI runner separately from the simulator smoke budget.
**Tech stack:** Swift, XCTest, macOS GitHub Actions.
**Spec:** [Cold-open measurement](../specs/2026-12-21-catalogue-cold-open-design.md).

## Global Constraints

Synthetic fixtures only. No timing-based pass/fail threshold. No changes to shipping code, data permissions, or release workflows in the baseline.

## Review Focus

Wrong record count, missing final record, unexpected network access, incorrectly timed setup, and conflating macOS runtime initialization with iPhone process or filesystem cold start.

- [ ] Extend the existing identity fixture to generate unique synthetic products; keep default fixtures unchanged.
- [ ] Measure five offline cold-runtime samples after seeding the cache, recording payload size, all samples, and median.
- [ ] Require each reopen to return the same manifest, product count and exact last product; assert no loader calls.
- [ ] Run the benchmark in release mode on the same runner class for baseline and candidate. Keep the candidate off main until comparable evidence and recovery/expiry regressions pass.
