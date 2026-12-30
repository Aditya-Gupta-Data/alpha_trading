# Socratic course: why there is no proven edge yet, despite all the data

*Saved 2026-12-30, mid-lesson. This is a learner's progress record, not a system
spec. Nothing here changes trading behaviour.*

## How to resume

Open Claude Code in this repository and type:

```
/socratic-tutor resume from: docs/learning/edge_gap_socratic_progress.md
```

The skill is in `.claude/skills/socratic-tutor/SKILL.md`. Restart Claude Code if
the command does not appear. Continue from "Pending question" below; do not
repeat the diagnostic.

## Skill map

```
Topic: Why alpha_trading has no proven edge    overall: ████░░░░░░ 40%
----------------------------------------------------------------------
1 Edge vs. information     [██████░░░░]  3/5
2 Options payoffs          [██████░░░░]  3/5  <- current focus
3 Trading costs            [██░░░░░░░░]  1/5
4 Evidence                 [██████░░░░]  3/5
5 Risk and sizing          [██░░░░░░░░]  1/5
6 Diagnosis                [██░░░░░░░░]  1/5
----------------------------------------------------------------------
```

Target: 4/5 on every subskill, then a final mixed assessment.

## Covered so far

| Subskill | Shown by the learner | Still open |
|---|---|---|
| 1 Edge vs. information | Prices react to results against expectations; public data everyone has is not an edge; private early data can still lose if more was expected | How to *measure* expectations. Options were used for this later, but it has not been retested unprompted |
| 2 Options payoffs | Expectancy from win rate and sizes; read a 5% expected move from a straddle price and chose to sell; a 90% win rate can lose money | Wings and iron butterflies were only just explained; spreads and condors untested |
| 3 Trading costs | Model prices can be unrealistic | Put the PAPER_2L vs PAPER_2L_LIVE gap down to look-ahead bias, which does not fully explain it. Named no way to check |
| 4 Evidence | One winner among several accounts may be luck; tests in calm markets do not cover a regime change | What would count as proof, and how many trades |
| 5 Risk and sizing | 16 trades at 2% is a ceiling of 32% | What per-trade sizing misses when positions are related |
| 6 Diagnosis | Not started | Using the desk's own records to test an explanation |

## Misconceptions to retest

- Halved the straddle's expected move (read ₹20 on a ₹500 stock as 490-510).
  Corrected through questions, then right on a new case.
- Thought a tested "trade only when calm" rule would avoid a shock that arrives
  after entry. Accepted the contradiction when walked through it.

## Pending question

A stock is at ₹2,000. You sell the ₹2,000 call and put for ₹100, and buy a ₹2,150
call and a ₹1,850 put for ₹20 together. You do this 10 times. Nine times the stock
finishes at ₹2,060; once it jumps to ₹2,500. (Without wings, the 10 trades lost
₹40 per share in total.)

**What do you make on each calm trade, and what is the new total across all 10?**

## Project facts used in the lesson

- Account results: the `HANDOVER.md` performance read of 2026-12-04.
- Account design: `docs/ACCOUNTS.md`.
- The 16 open positions: `docs/observation_week_ledger.md`, diagnostic of
  2026-10-16.

The lesson used these documents only. The source code was not reviewed, so the
cause of the missing edge is **not established** here; finding it is subskill 6.
