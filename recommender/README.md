# Care-first placement recommender

The placement rule chooses a shelter for one stray dog:

1. Only shelters with the authority to take the dog are considered.
2. Each required care item is answered **Yes**, **No** or **Unknown** by staff who can commit space and care for the dog's arrival time and stay.
   - Ordinary care: suitable housing, daily care.
   - Extra observation (only when an observation plan already exists): suitable housing, daily care, observation plan.
3. Any **No** excludes the shelter for this request. All **Yes** makes it a confirmed candidate. Otherwise it needs more information. A missing answer counts as Unknown.
4. The nearest confirmed candidate is selected. With none, the rule holds the placement and lists the missing answers. If every shelter is excluded, the search moves on.

A distance-only rule (always the nearest authorised shelter) is included for comparison.

## Two implementations of one rule

| File | Runs where | Purpose |
| --- | --- | --- |
| `recommender/shelter_rules.py` | Python 3.10+ | Reference implementation |
| `recommender/audit_shelter_rules.py` | Python 3.10+ | Tries all 81 and 729 answer combinations and writes CSV/JSON results |
| `recommender/test_shelter_rules.py` | Python 3.10+ | Unit tests, including the study's counts |
| `outputs/recommender-core.js` | Browser | Same rule, used by `outputs/recommend.html`; works on GitHub Pages |

GitHub Pages serves static files only, so the website runs the JavaScript version. The Python files are for verification and are not deployed. Both must give the same counts; the page's **Rule check** button and the Python tests check the same numbers.

## Run the Python audit

Python 3.10 or newer, standard library only. From the project folder:

```powershell
python -m unittest discover -s recommender -v
python recommender/audit_shelter_rules.py --check
```

The audit writes `reports/recommender/ordinary_situations.csv`, `extra_observation_situations.csv`, the two `*_downgrades.csv` files and `summary.json`.

## Expected counts

Two imaginary shelters at 4 km and 8 km, both authorised:

| Count | Ordinary care | Extra observation |
| --- | ---: | ---: |
| Situations | 81 | 729 |
| Distance-only: nearest shelter all Yes / needs answers / has a No | 9 / 27 / 45 | 27 / 189 / 513 |
| Care-first: near / far / hold and ask / both excluded | 9 / 8 / 39 / 25 | 27 / 26 / 315 / 361 |
| One Yes changed to Unknown: tests / switched / hold and ask / distinct final answers | 34 / 2 / 32 / 30 | 159 / 3 / 156 / 150 |

These counts describe imaginary situations, not how often a situation happens at a real shelter.
