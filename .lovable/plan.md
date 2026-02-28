
# Plan: Full-Stack Teen Patti with Room Access

## Overview
Transform the current mock-based Teen Patti game into a fully functional real-time multiplayer experience. Currently the game page uses hardcoded mock players and the lobby shows static tables. This plan connects everything to the database with real-time updates so multiple players can sit at the same table, see each other's actions live, and play actual rounds.

## What Already Exists
- Full UI: game table, player seats, betting controls, cards, chips, lobby
- Database tables: game_tables, game_sessions, game_players, wallets, profiles
- Auth system with roles, profiles, wallets
- Private room creation and join-by-code dialogs
- 29-card game logic (deck, shuffle, deal, hand comparison)

## What Needs to Be Built

### Phase 1: Live Lobby (Fetch Real Tables)

**File: `src/pages/Lobby.tsx`**
- Replace `generateMockTables()` with a real query to `game_tables` joined with a count of current players from `game_sessions`/`game_players`
- Subscribe to realtime changes on `game_tables` so player counts update live
- Wire the "Create Table" button to insert into `game_tables` (similar to CreatePrivateRoomDialog but for public tables)
- Show the user's wallet balance from AuthContext

### Phase 2: Join Table Flow

**New file: `src/components/lobby/JoinTableDialog.tsx`**
- When a player clicks "Join Table", show a buy-in dialog
- Player selects buy-in amount (between table min/max)
- On confirm:
  1. Create or find an active `game_session` for the table
  2. Insert into `game_players` with chosen seat, buy-in chips
  3. Deduct buy-in from wallet via `process_wallet_transaction`
  4. Navigate to `/game/:tableId`

**Database migration:**
- Add RLS policy for `game_players` INSERT: authenticated users can insert their own record
- Add RLS policy for `game_sessions` INSERT: authenticated users can create sessions for tables they have access to

### Phase 3: Real-Time Game Page

**File: `src/pages/Game.tsx`** (major rewrite)
- Replace mock game state with data fetched from `game_sessions` + `game_players`
- Subscribe to realtime changes on the `game_sessions` and `game_players` tables
- When game state changes in DB, UI updates automatically for all players at the table
- Show real player names/avatars from profiles
- Player's own hand comes from their `game_players.hand` record (only visible to them via RLS)
- Other players' hands show as face-down cards

**New hook: `src/hooks/useGameSession.ts`**
- Fetches the current game session for a table
- Subscribes to realtime updates on `game_sessions` (pot, round, phase, current_player_index)
- Subscribes to realtime updates on `game_players` (bets, folds, chips)
- Returns structured game state matching the existing `GameState` interface
- Handles player join/leave events

### Phase 4: Server-Side Game Engine (Edge Function)

**New edge function: `supabase/functions/game-action/index.ts`**
- Handles all game actions server-side to prevent cheating
- Accepts POST with: `{ action: 'deal' | 'bet' | 'call' | 'raise' | 'fold' | 'check' | 'show', sessionId, amount? }`
- Validates:
  - Player is authenticated and in the session
  - It is the player's turn (`current_player_index`)
  - Action is valid for current phase
  - Bet amount is within range and player has enough chips
- Executes action:
  - **deal**: Shuffles deck, assigns 3 cards to each player's `hand` column, sets phase to `betting`
  - **bet/call/raise**: Deducts from player chips, adds to pot, advances `current_player_index`
  - **fold**: Sets `has_folded = true`, advances turn
  - **check**: Advances turn (if no bet to match)
  - **show/showdown**: Compares hands, awards pot to winner, updates wallets
- Updates `game_sessions` and `game_players` rows (which triggers realtime for all connected clients)

### Phase 5: Enable Realtime

**Database migration:**
- `ALTER PUBLICATION supabase_realtime ADD TABLE public.game_sessions;`
- `ALTER PUBLICATION supabase_realtime ADD TABLE public.game_players;`
- `ALTER PUBLICATION supabase_realtime ADD TABLE public.game_tables;`
- Add RLS policies for game_players INSERT (players can join)
- Add RLS policies for game_sessions INSERT (create session when first player joins)

### Phase 6: Game Actions Integration

**File: `src/pages/Game.tsx`**
- Replace local `handleFold`, `handleCall`, `handleRaise`, `handleCheck` with calls to the `game-action` edge function
- Each action sends a POST request; the edge function updates the DB; realtime pushes the update to all players
- Timer auto-folds via the edge function (or a scheduled check)

### Phase 7: In-Game Chat

**Database migration:**
- Create `game_chat` table: `id, session_id, user_id, message, created_at`
- Enable realtime on `game_chat`
- RLS: players in the session can read/write

**New component: `src/components/game/GameChat.tsx`**
- Slide-out panel triggered by the existing chat button
- Shows messages in real-time
- Input at bottom for sending messages
- Shows player name + avatar with each message

---

## Technical Architecture

```text
+------------------+       +-------------------+       +------------------+
|   Player A       |       |   Player B        |       |   Player C       |
|   (Browser)      |       |   (Browser)       |       |   (Browser)      |
+--------+---------+       +--------+----------+       +--------+---------+
         |                          |                            |
         |  POST /game-action       |  POST /game-action         |
         v                          v                            v
+--------+----------+------+-------+-----------+--------+-------+--------+
|                    Edge Function: game-action                           |
|  - Validates turn, action, amounts                                     |
|  - Updates game_sessions, game_players                                 |
|  - Awards pot on showdown                                              |
+--------+----------+------+-------+-----------+--------+-------+--------+
         |                          |                            |
         v                          v                            v
+--------+-------------------------------------------------------------+--+
|                         Database (Realtime enabled)                       |
|  game_sessions: phase, pot, round, current_player_index                  |
|  game_players: hand (private), chips, bet, has_folded                    |
|  game_chat: messages                                                     |
+--------------------------------------------------------------------------+
         |                          |                            |
         | Realtime subscription    | Realtime subscription      | Realtime
         v                          v                            v
   All browsers receive updates instantly via WebSocket
```

## Files Summary

| Action | File | Purpose |
|--------|------|---------|
| Modify | `src/pages/Lobby.tsx` | Fetch real tables from DB, realtime player counts |
| Create | `src/components/lobby/JoinTableDialog.tsx` | Buy-in dialog, seat selection, wallet deduction |
| Create | `src/hooks/useGameSession.ts` | Realtime game state hook |
| Modify | `src/pages/Game.tsx` | Replace mocks with real DB + realtime |
| Create | `supabase/functions/game-action/index.ts` | Server-side game engine |
| Create | `src/components/game/GameChat.tsx` | In-game chat UI |
| Create | Migration SQL | Realtime enablement, game_chat table, RLS policies |

## Security Considerations
- All game actions go through the edge function (server-side) -- no client-side state manipulation
- Hand data is protected by RLS: players can only see their own hand column
- `game_players_public` view already exists to hide hand data from other players
- Wallet transactions use the existing `process_wallet_transaction` function with ownership checks
- Room codes are validated server-side via the existing `lookup_table_by_code` function

## Implementation Order
1. Database migration (realtime + chat table + RLS policies)
2. `useGameSession` hook
3. Lobby page (real data)
4. Join table dialog
5. Game action edge function
6. Game page rewrite
7. In-game chat
