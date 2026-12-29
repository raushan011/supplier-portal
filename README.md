# Supplier Portal

A small, working supplier portal: RFQs with an approved bid list, versioned quotes read from Excel workbooks, buyer review, split awards, and a 3D part viewer with private comment pins.

Express + TypeScript + MongoDB, a Python document service, and React with React Three Fiber.

## Run it

You need Docker with Compose. From the repository root:

```
docker compose up --build
```

Open **http://localhost:8080**. Use `PORT=9000 docker compose up` for another port, and `docker compose down -v` to start again from the seed data.

The sign-in page has a button for each demo user (password `demo1234`). Each browser tab keeps its own session, so you can have a buyer, a manager and two suppliers open side by side.

| User | Who | Supplier state |
|---|---|---|
| `buyer@demo.test`, `manager@demo.test` | Staff | |
| `aoki@demo.test` | Aoki Precision | Approved |
| `baltic@demo.test` | Baltic Castings | Active |
| `chola@demo.test` | Chola Forge | Candidate |
| `delta@demo.test` | Delta Stampings | Blocked |

### A five-minute tour

1. **Buyer:** New RFQ, Add all eligible, Submit for approval. **Manager:** Approve. **Buyer:** Send.
2. **Aoki:** open the RFQ and upload `doc-service/samples/3-problems.xlsx`. **Baltic:** upload `2-reordered.xlsx`. The status changes live.
3. **Buyer:** open the RFQ. Flagged cells are yellow. Double-click one to correct it, or use the button in the cell. Then confirm both quotes.
4. **Anyone:** click the 3D model to pin a comment. Try *Explode* and *Section*. Click a comment to fly to its pin.
5. **Buyer:** press **+7 d** three times. The RFQ gets its reminder on the way if you stop inside the last 24 hours, then closes. Recommend a split award. **Manager:** approve it, then look at the audit log and press *Check integrity*.

## Clicks to send an RFQ: 5

From the RFQ list to a sent RFQ, across both people, not counting sign-in:

1. Buyer: **New RFQ** (part, title, quantity, currency and 21 days are filled in)
2. Buyer: **Add all eligible**
3. Buyer: **Submit for approval**
4. Manager: **Approve**, in the list
5. Buyer: **Send to suppliers**, in the list

Choosing two suppliers one by one instead makes it six.

## 3D model: measurements

Part model: [Car Concept](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept) by Eric Chadwick, © 2024 Darmstadt Graphics Group GmbH, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), from the Khronos glTF Sample Assets. The optimised file is a modified version of it.

| | Original | Optimised |
|---|---|---|
| File size | 11.8 MB | 3.3 MB |
| Triangles | 213,347 | 149,285 |
| Draw calls | 116 | 116 |
| Model shown, local network | 0.9 s | 0.8 s |
| Model shown, simulated 10 Mbit/s and 40 ms delay | 12.1 s | 5.2 s |
| Rest of the page usable at 10 Mbit/s | 0.9 s | 0.9 s |
| Frame rate on a laptop, 6 runs each | 7 to 56 fps, uneven | 55 to 60 fps |
| Slowest 5% of frames on that laptop | 26 ms or longer (up to 868 ms) | 17 to 21 ms or longer |
| Median frame time, **no GPU** | 136 ms (7 fps) | 115 ms (9 fps) |

**Laptop:** Windows, Intel UHD Graphics 620 (integrated), 8 logical cores, Chrome, 866 × 460 viewer at 135% scaling. I ran three turns of each file, then three more of each. The optimised file held 60 fps in five of six runs, which is the screen's limit, so it may have room to spare. The original gave 24, 15, 15, 56, 53 and 7 fps. That spread means other work on the laptop played a part, so read it as "stutters under load", not as a fixed ratio.

**Load times and the no-GPU row:** a cloud virtual machine with 4 cores of an Intel Xeon at 2.3 GHz and no graphics card, where Chrome drew every pixel on the CPU (SwiftShader). Those frame rates are a worst case.

To measure on your machine, press **Measure** under the viewer. It turns the part once and shows frame rate, frame times and the graphics card. Add `?model=original` to the page address to compare.

Rebuild the optimised file with `cd tools/optimise-model && npm ci && npm start`. A looser simplification tolerance reached 2.6 MB and 102,000 triangles but left visible shading faults on the door and bonnet, so I kept the tighter one. Textures are WebP. KTX2 would also save graphics memory, but needs an extra native tool.

## How it works

```
browser ── nginx ── api (Express) ── MongoDB (single-node replica set)
                     │  └── files, one folder per supplier
                     └── doc-service (Python, not reachable from outside)
```

| Topic | Where | In short |
|---|---|---|
| State machines | `api/src/stateMachine.ts` | Two tables: from, to, who. One function writes each state |
| Transactions | `Database.tx` in `api/src/db.ts` | A change, its audit entry and any follow-up job commit together |
| Deadlines | `api/src/services/deadlines.ts` | Compares stored deadlines with the clock every 5 s. The upload checks the deadline itself too |
| Simulated clock | `api/src/clock.ts` | An offset in MongoDB. It only moves forward. `ENABLE_SIM_CLOCK` turns it off |
| Audit log | `api/src/audit.ts` | Append-only, each entry holds the hash of the one before |
| Extraction queue | `api/src/services/extraction.ts` | Jobs in MongoDB with a lease and growing waits. An outage delays reading and loses nothing |
| Reading workbooks | `doc-service/app/` | Finds the header row, maps renamed columns, parses amounts, flags doubts, never changes a value |
| Pins | `web/src/viewer/` | Mesh name plus a point in that mesh's own coordinates. No world-space fallback |

### Where supplier isolation is enforced

| Layer | Rule |
|---|---|
| Token | The supplier id comes from the signed token, never from the URL or body |
| Queries | `Scope` (`api/src/scope.ts`) is the only way to supplier-owned collections. It adds the supplier id to every filter and insert. A test fails if other code opens them |
| Files | The scoped query must find the record, and its path must lie in the token's folder |
| Comments and pins | Same layer. Staff must name the supplier whose thread they want |
| 3D model | Only for suppliers invited to an RFQ with that part |
| WebSocket | Same rule for every message. Messages say only that something changed, and the browser fetches it through the API |

Someone else's record returns 404, so its existence is not revealed.

### Pins and model optimisation

glTF quantisation rescales a mesh's local space, which would shift every stored pin. The optimiser therefore leaves positions unquantised, never merges or renames nodes, and stops if a mesh's transform changed. The same pin sits on the same spot in both files.

## Tests

```
cd api && npm ci && npm test                 # 47 tests
cd doc-service && python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt && python -m pytest     # 22 tests
```

The API tests need Node 22 or later. They start an in-memory MongoDB **replica set** (downloaded on the first run), because transactions fail on a standalone server. To use your own, set `TEST_MONGO_URL`. They cover all 16 pairs of supplier states, the bid-list rule, isolation with tampered ids, forged tokens and forged file paths, WebSocket filtering, reminder and closing, audit tampering, transaction rollback, a document service outage and the award.

The Python tests run the sample workbooks in `doc-service/samples/` and check the exact flags:

| Sample | Flags |
|---|---|
| `1-clean.xlsx` | none |
| `2-reordered.xlsx` | process: unsure of column. All figures equal the clean sample |
| `3-problems.xlsx` | logistics missing, total does not add up, wrong currency |

`4-second-supplier.xlsx` is a second clean quote for comparisons.

## What changed from the plan

| Plan | Built | Why |
|---|---|---|
| Local AI extraction | Not built | Dropped after the plan review, covered in the design document |
| World-space pin fallback | Removed | Plan review: it drifts in an exploded view |
| Python worker takes jobs and calls back | The API takes the job and calls the Python service | The service needs no database access and no callback endpoint |
| pandas, React Hook Form | Not used | openpyxl alone and plain form state were enough |
| Node 20 | Node 22 | Node 20 is out of support |
| Plus items | Model optimisation, live updates, split award, Japanese | Added after the required items worked. Escalation is not built |

## Assumptions

- Suppliers' quotes are visible to the buyer on arrival. This is a negotiated RFQ, not a sealed tender.
- The time a file arrives decides whether it met the deadline, not the time it was read.
- A blocked supplier can still read its own history but cannot send anything. Unblocking returns it to Candidate.
- Active can only be reached through an approved award.
- The portal does not convert currencies. The buyer confirms that figures are in the RFQ's currency, or asks for a new version.
- A quote can be confirmed only if its costs add up to its total, within one cent.
- One part per RFQ in the form. The data model and the document service handle several.

## Known limits

Left out on purpose, and described in the design document: registration, escalation, email delivery (notifications appear in the portal), virus scanning, sign-in throttling and token revocation. The WebSocket hub lives in one API process, so a second instance would need MongoDB change streams. Detailed flag messages from the document service are in English only.

## Use of AI tools

I used Claude (Anthropic) as a coding agent. Working from the brief, my reviewed plan and the review comments, it wrote the code, the tests, the sample workbooks and the first version of this README and the design document.

How the output was checked: tests written against the brief's rules, an automated browser run through the whole flow with four users signed in at once, a live test with the document service stopped and the API restarted, side-by-side images of the original and optimised model, and measurements taken from the running build. The chat sessions are saved.
