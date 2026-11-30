# Agentic UI: travel planning agent demo

A2UI v0.9 over AG-UI, React + MUI, Azure OpenAI, no Node.

**The pitch.** Agentic AI's core bottleneck isn't thinking, it's *acting*. The agent answers in seconds, then waits
minutes while a person reads, decodes and types. With **Agentic UI**, the agent hands over the right interface, so people
**Read fast → Understand fast → Act fast**.

```
User / UI event ─► AG-UI (SSE) ─► Agent reasons ─► UI tool call ─► A2UI v0.9 messages ─► React + MUI renderer
                    POST /agent    Live LLM or       ui_stays()       one new PAGE in the      picks stay in the
                                   Linear Fallback                    trip card                browser until "Build"
```

## Run

```powershell
.\run.ps1
```

This opens **http://127.0.0.1:8000/present** (the slides). The last slide's **Enter demo** opens the app in place.
The app on its own is at **http://127.0.0.1:8000/**. **Linear Fallback** needs no keys. For **Live LLM**, fill in `GenUI_For_Agents/.env`:

| Variable | Example |
|---|---|
| `AZURE_OPENAI_API_KEY` | your key |
| `AZURE_OPENAI_ENDPOINT` | `https://my-resource.openai.azure.com/` (a `…/openai/v1` endpoint also works) |
| `AZURE_OPENAI_DEPLOYMENT` | your deployment name, e.g. `gpt-4o` or `gpt-4.1` |
| `AZURE_OPENAI_API_VERSION` | `2024-10-21` (default) |

For any other OpenAI-compatible provider, set `LLM_PROVIDER=openai` plus `OPENAI_API_KEY`, `OPENAI_BASE_URL` and `OPENAI_MODEL`.

## Slides (`/present`)

Use the arrow keys, Page Up/Down, Space or the scroll wheel. Each slide animates in.

1. **The evolution:** 2022 chat-based text interface → 2024 reasoning + question clarifier → **now Agentic UI** (a.k.a. Generative UI).
2. **The human bottleneck (classic agent–human interaction):** an illustrative 18-minute task. The agent takes 6 min (33%); the human takes 12 min (67%): read 2 min (11%), understand 4 min (22%), respond 6 min (33%). Ends on *Read Fast. Understand Fast. Act Fast.*
3. **Less typing:**
   - (a) the chatbot asks numbered questions and you type everything;
   - (b) a Copilot-style clarifier: one question at a time; pick an answer and the next appears (auto-plays, or click it);
   - (c) a big **?** with **Redirect to Demo**.
4. **Enter demo:** opens the Travel Planning Agent full-screen. The app's **Back to slides** button (or Esc) returns.

## Demo script

Each agent response is its own message with its own card, and each tap that goes to the agent appears as a user message in words.

1. **Vague ask** (*"Plan a trip to Kyoto for me."*). The agent replies with a **form card**: three short steps (where & when with a calendar, who & budget, trip style).
   Submit early and an on-window alert lists what's missing; the form jumps to that step. The check runs in the browser (A2UI `checks`), with no agent call.
   **Show me options** sends the form. It appears as *"Here are my trip details: …"* and the form card locks as "Sent".
2. The agent replies with an **options card**: Overview (with its reasoning), Flights, Stays (split stay recommended: ≈ 1.7 h less travel), Worth seeing, Where to eat, and Estimate. A **Complete ask** skips the form and starts here.
3. **Pick, don't type.** Choose a flight and a stay, and tap places to add them. The **Estimate** page recalculates in the browser on every tap; the trace shows *client* writes and **no agent calls**.
4. **Plan my trip** is blocked until a flight and a stay are chosen, and the card jumps to the missing page. Once you've chosen, it sends *"Plan my trip with these selections: …"*.
   The agent replies with a **plan card**: **Itinerary** (built from your picks, near each night's base), **Budget** (equal to the live estimate; same formula) and **Essentials** (transfer, transport, forex, visa, tips).
5. **Half the details** icebreaker (*"…spa getaway… for the two of us, flying from Bengaluru. We're vegetarian."*). The form arrives prefilled with what the agent understood: origin, 2 travelers, resort & chill and the vegetarian note are each ticked *"from your message"*, under a *"What I understood"* note. It opens on the step that still needs dates; budget is the only other gap.
6. **Relatives mentioned** icebreaker. The agent never assumes relatives; here you mention them, so it asks **one follow-up** (stay with them or a hotel nearby, and their area).
   If you stay with them, the recommended stay is free ("Stay with relatives"), with an optional 2-night hotel treat. Every other day is kept free, food costs drop, and the airport shuttle goes door-to-door to their area.
7. Trace panel:
   - **Lane filters** (click one category or **All**).
   - **Click a row** to expand its JSON inline; click again to collapse.
   - **Drag** the divider to resize, and **Trace** in the header (or the button in the metrics grid) hides or shows the panel.
   - **Token usage**: one full plan, simulated call by call (`token_compare.py`) and counted with a GPT-4o tokenizer, priced at **$2.50/M input** and **$10/M output**.

     | One full plan | Text-only | Agentic UI |
     |---|---|---|
     | Prompt per call (system + tools) | 1,061 | 934 |
     | Model calls | 3 | 2 |
     | Input tokens | 7,237 (2,420 are raw tool results, read once) | 2,180 (54 are tool results) |
     | Output tokens | 2,032 | 132 |
     | Cost per plan | $0.0384 | $0.0068 (−82%) |

     - **Text-only agent:** a production prompt (style guide, formatting rules, full jailbreak and accuracy guardrails) with 4 data tools. It reads the raw data once, after the user's details are in (results are then pruned from later calls), types every option in markdown, and re-reads its own reply on the next call.
     - **Agentic UI:** only UI tools; the pre-tool hook fetches and renders the data, so the model reads one-line results and writes parameters.
     - The green return-on-investment box explains the difference.
   - **Text vs UI**: the same plan as a wall of text.
8. **UI Catalogue** lists the 10 custom components and the 4 UI tools the agent can call. Each shows the exact description the LLM sees (including *when to call it*) and a live preview of the page it renders.

## How the agent works: UI tools + a pre-tool hook

The LLM only sees **four UI tools**, and its system prompt only covers orchestration:

| Step | When | UI tool |
|---|---|---|
| 1. Requirements | Anything missing (or relatives mentioned without details) | `ui_trip_form(ask, known)`: prefilled with what it understood |
| 2. Options | Everything known (message or form submit) | `ui_trip_options(trip details)` |
| 3. Plan | `plan_trip` event from the UI | `ui_trip_plan(flight_id, stay_id, place_ids)` |
| 4. Changes | User types e.g. "make it cheaper" | `ui_adjust(change)` |

When the model calls a UI tool, a **pre-tool hook** (`hook.py`) runs first:
1. It calls the data tools (`search_travel`) with the model's parameters.
2. It runs the planner (`planner.py`): purpose-driven stays and split stays, relatives' homes, late-arrival shuttles, places, itinerary, budget and essentials.
3. It renders the pages one at a time.

The model gets back a one-line summary, never the data. The trace shows this as **Agent → Hook → A2UI → Renderer**.

The **Linear Fallback** makes the same decision with rules (`fallback.py`) and calls the same tools, so Live and Fallback render **identical** UI. This was verified over AG-UI with a mock model: byte-identical A2UI on every turn, only the 4 UI tools offered, and tool results of at most 189 characters.

The trip data is **synthetic**, BLR → Kyoto, in INR: flights, 9 hotels, 16 sights (with entry fees), spas and shows, vegetarian-flagged restaurants, transfers, transport, forex, eVISA, and area-to-area transit times.

## Branding and no-Node

Colours come from brillio.com's CSS tokens:
- Deep Indigo `#211747`
- Green `#2CC84D`
- Violet `#6840FF`
- Canvas `#F6F6F1`
- Lavender `#EAE6FA`

The font is **Outfit**, served locally. React 18, MUI v5 (UMD builds), htm and the fonts are saved locally in `travel_demo/static/vendor`, so there's no npm and it also runs offline.

## Files

| Path | What |
|---|---|
| `travel_demo/server.py` | `POST /agent` (AG-UI), `/api/config`, `/api/catalog`, `/` app, `/present` slides |
| `travel_demo/agent.py` | Live LLM loop (streamed tool calls) and the Linear Fallback runner, sharing one AG-UI emitter |
| `travel_demo/ui_tools.py` | Orchestration prompt, the 4 UI tools, the text-agent baseline prompt, and the A2UI page renderers |
| `travel_demo/hook.py` | Pre-tool hook: UI tool call → data tools → planner → pages |
| `travel_demo/planner.py` | Planning logic: stays, flights, transfers, places, itinerary, essentials |
| `travel_demo/token_compare.py` | Token simulation, Agentic UI vs text-only (writes `token_comparison.json`) |
| `travel_demo/catalog.py` | Custom A2UI catalog: basic + PlanPager, DateRangeInput, OptionCard, PlaceCard, BudgetEstimate, BudgetBreakdown, ItineraryDay, StatTile, InfoTile, ReasoningNote |
| `travel_demo/fallback.py` | Rule-based stand-in for the LLM's decision: which UI tool, with which parameters |
| `travel_demo/kyoto_data.py` | Synthetic inventory, date resolution, and the shared budget formula |
| `travel_demo/validate_a2ui.py` | Validates every generated message against the official v0.9 schemas + the custom catalog |
| `travel_demo/schemas/` | The 12 files used from Google's A2UI repo (v0.9 JSON schemas + basic catalog, Apache-2.0); only the validator and `catalog.py` read them |
| `travel_demo/static/present.html` | The slides |
| `travel_demo/static/a2ui-store.js` / `a2ui-react.js` / `app.js` | A2UI client state, React + MUI renderer, app shell + trace + catalogue |
