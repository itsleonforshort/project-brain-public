---
type: decision
region: frontal
status: done
description: Every new workflow runs on the test table before the real one.
updated: 2026-03-10
---

# 2026-03-10 Use The Test Table First

Decided with [[Dana Reyes]]. A new workflow reads and writes the test copy of the [[Leads Table]] until it has passed its tests.
