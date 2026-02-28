import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

type Suit = "hearts" | "diamonds" | "clubs" | "spades";
type Rank = "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";
interface Card { suit: Suit; rank: Rank; id: string; }

function createDeck(): Card[] {
  const suits: Suit[] = ["hearts", "diamonds", "clubs", "spades"];
  const ranks: Rank[] = ["2", "3", "4", "5", "6", "7", "8"];
  const deck: Card[] = [];
  suits.forEach((suit) => ranks.forEach((rank) => deck.push({ suit, rank, id: `${rank}_${suit}` })));
  deck.push({ suit: "hearts", rank: "9", id: "9_hearts" });
  return deck;
}

function shuffleDeck(deck: Card[]): Card[] {
  const s = [...deck];
  for (let i = s.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [s[i], s[j]] = [s[j], s[i]];
  }
  return s;
}

function getCardValue(card: Card): number {
  if (card.rank === "9" && card.suit === "hearts") return 100;
  return parseInt(card.rank);
}

function isTrail(cards: Card[]): boolean {
  return cards.length === 3 && cards[0].rank === cards[1].rank && cards[1].rank === cards[2].rank;
}

function compareHands(h1: Card[], h2: Card[]): number {
  const t1 = isTrail(h1), t2 = isTrail(h2);
  if (t1 && t2) return parseInt(h1[0].rank) - parseInt(h2[0].rank);
  if (t1) return 1;
  if (t2) return -1;
  return Math.max(...h1.map(getCardValue)) - Math.max(...h2.map(getCardValue));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("Missing authorization");

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const anonKey = Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!;

    // Auth client to get the user
    const authClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authError } = await authClient.auth.getUser();
    if (authError || !user) throw new Error("Unauthorized");

    // Service role client for mutations
    const db = createClient(supabaseUrl, serviceKey);

    const body = await req.json();
    const { action, sessionId, tableId, amount, buyIn, seatPosition } = body;

    // ========== JOIN TABLE ==========
    if (action === "join") {
      if (!tableId) throw new Error("tableId required");

      // Get table info
      const { data: table, error: tErr } = await db
        .from("game_tables")
        .select("*")
        .eq("id", tableId)
        .eq("is_active", true)
        .single();
      if (tErr || !table) throw new Error("Table not found");

      const buyInAmount = buyIn || table.min_buy_in;
      if (buyInAmount < table.min_buy_in || buyInAmount > table.max_buy_in) {
        throw new Error(`Buy-in must be between ${table.min_buy_in} and ${table.max_buy_in}`);
      }

      // Check wallet balance
      const { data: wallet, error: wErr } = await db
        .from("wallets")
        .select("*")
        .eq("user_id", user.id)
        .single();
      if (wErr || !wallet) throw new Error("Wallet not found");
      if (wallet.available < buyInAmount) throw new Error("Insufficient balance");

      // Find or create active session for this table
      let { data: session } = await db
        .from("game_sessions")
        .select("*")
        .eq("game_table_id", tableId)
        .in("status", ["waiting", "playing"])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!session) {
        const { data: newSession, error: sErr } = await db
          .from("game_sessions")
          .insert({
            game_table_id: tableId,
            tenant_id: table.tenant_id,
            status: "waiting",
            pot: 0,
            dealer_index: 0,
            round: 0,
            game_state: { phase: "waiting", minBet: Number(table.small_blind), maxBet: Number(table.max_buy_in) },
          })
          .select()
          .single();
        if (sErr) throw new Error("Failed to create session: " + sErr.message);
        session = newSession;
      }

      // Check if already in session
      const { data: existingPlayer } = await db
        .from("game_players")
        .select("id")
        .eq("game_session_id", session.id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (existingPlayer) {
        return new Response(JSON.stringify({ sessionId: session.id, message: "Already in session" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Check seat count
      const { count } = await db
        .from("game_players")
        .select("*", { count: "exact", head: true })
        .eq("game_session_id", session.id);
      if ((count || 0) >= table.max_players) throw new Error("Table is full");

      // Find available seat
      const { data: takenSeats } = await db
        .from("game_players")
        .select("seat_position")
        .eq("game_session_id", session.id);
      const taken = new Set((takenSeats || []).map((s: any) => s.seat_position));
      let seat = seatPosition;
      if (seat === undefined || taken.has(seat)) {
        for (let i = 0; i < table.max_players; i++) {
          if (!taken.has(i)) { seat = i; break; }
        }
      }
      if (seat === undefined) throw new Error("No seats available");

      // Deduct buy-in from wallet
      await db.rpc("process_wallet_transaction", {
        _wallet_id: wallet.id,
        _type: "bet",
        _amount: buyInAmount,
        _description: `Buy-in for table ${table.name}`,
        _reference_id: session.id,
      });

      // Insert player
      const { error: pErr } = await db.from("game_players").insert({
        game_session_id: session.id,
        user_id: user.id,
        tenant_id: table.tenant_id,
        seat_position: seat,
        chips: buyInAmount,
        bet: 0,
        has_folded: false,
        is_current: false,
      });
      if (pErr) throw new Error("Failed to join: " + pErr.message);

      return new Response(JSON.stringify({ sessionId: session.id, seat }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ========== LEAVE TABLE ==========
    if (action === "leave") {
      if (!sessionId) throw new Error("sessionId required");

      const { data: player } = await db
        .from("game_players")
        .select("*")
        .eq("game_session_id", sessionId)
        .eq("user_id", user.id)
        .single();
      if (!player) throw new Error("Not in this session");

      // Return remaining chips to wallet
      if (player.chips > 0) {
        const { data: wallet } = await db
          .from("wallets")
          .select("id")
          .eq("user_id", user.id)
          .single();
        if (wallet) {
          await db.rpc("process_wallet_transaction", {
            _wallet_id: wallet.id,
            _type: "win",
            _amount: player.chips,
            _description: "Cash out from table",
            _reference_id: sessionId,
          });
        }
      }

      await db.from("game_players").delete().eq("id", player.id);

      // If no players left, end session
      const { count } = await db
        .from("game_players")
        .select("*", { count: "exact", head: true })
        .eq("game_session_id", sessionId);
      if ((count || 0) === 0) {
        await db
          .from("game_sessions")
          .update({ status: "finished", ended_at: new Date().toISOString() })
          .eq("id", sessionId);
      }

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ========== GAME ACTIONS (deal, bet, call, raise, fold, check, show) ==========
    if (!sessionId) throw new Error("sessionId required");

    // Fetch session + players
    const { data: session, error: sessErr } = await db
      .from("game_sessions")
      .select("*")
      .eq("id", sessionId)
      .single();
    if (sessErr || !session) throw new Error("Session not found");

    const { data: players, error: plErr } = await db
      .from("game_players")
      .select("*")
      .eq("game_session_id", sessionId)
      .order("seat_position", { ascending: true });
    if (plErr || !players) throw new Error("Failed to fetch players");

    const gameState = (session.game_state as any) || {};
    const currentPlayer = players.find((p: any) => p.user_id === user.id);
    if (!currentPlayer) throw new Error("Not in this session");

    // ---- DEAL ----
    if (action === "deal") {
      if (players.length < 2) throw new Error("Need at least 2 players to deal");
      if (gameState.phase && gameState.phase !== "waiting" && gameState.phase !== "showdown") {
        throw new Error("Cannot deal now, game in progress");
      }

      const deck = shuffleDeck(createDeck());
      let cardIdx = 0;

      // Deal 3 cards to each player
      for (const p of players) {
        const hand = [deck[cardIdx++], deck[cardIdx++], deck[cardIdx++]];
        await db
          .from("game_players")
          .update({ hand: JSON.stringify(hand), bet: 0, has_folded: false, is_current: false, chips: p.chips })
          .eq("id", p.id);
      }

      // Set first player as current
      const dealerIdx = (session.dealer_index + 1) % players.length;
      const firstPlayerIdx = (dealerIdx + 1) % players.length;
      await db
        .from("game_players")
        .update({ is_current: true })
        .eq("id", players[firstPlayerIdx].id);

      // Update session
      const minBet = Number(gameState.minBet || 10);
      await db
        .from("game_sessions")
        .update({
          status: "playing",
          round: session.round + 1,
          pot: 0,
          dealer_index: dealerIdx,
          current_player_index: firstPlayerIdx,
          started_at: session.started_at || new Date().toISOString(),
          game_state: {
            ...gameState,
            phase: "betting",
            currentBet: 0,
            minBet,
            maxBet: Number(gameState.maxBet || 5000),
          },
        })
        .eq("id", sessionId);

      return new Response(JSON.stringify({ success: true, phase: "betting" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // For betting actions, validate it's this player's turn
    const currentIndex = session.current_player_index;
    if (currentIndex === null || currentIndex === undefined) throw new Error("Game not started");
    if (players[currentIndex]?.user_id !== user.id) throw new Error("Not your turn");
    if (currentPlayer.has_folded) throw new Error("Already folded");

    const currentBet = Number(gameState.currentBet || 0);
    const minBet = Number(gameState.minBet || 10);

    // Find next active player
    function getNextPlayerIndex(fromIndex: number): number {
      let next = (fromIndex + 1) % players.length;
      let attempts = 0;
      while (players[next].has_folded && attempts < players.length) {
        next = (next + 1) % players.length;
        attempts++;
      }
      return next;
    }

    // Check if round is over (all active players have matched the bet)
    function isRoundOver(updatedPlayers: any[], newBet: number): boolean {
      const active = updatedPlayers.filter((p: any) => !p.has_folded);
      if (active.length <= 1) return true;
      // All active players must have bet the same amount (or be all-in)
      return active.every((p: any) => Number(p.bet) === newBet || Number(p.chips) === 0);
    }

    // ---- FOLD ----
    if (action === "fold") {
      await db.from("game_players").update({ has_folded: true, is_current: false }).eq("id", currentPlayer.id);

      // Check if only one player remains
      const activePlayers = players.filter((p: any) => !p.has_folded && p.id !== currentPlayer.id);
      if (activePlayers.length === 1) {
        // Winner gets the pot
        const winner = activePlayers[0];
        const newChips = Number(winner.chips) + Number(session.pot);
        await db.from("game_players").update({ chips: newChips, is_current: false }).eq("id", winner.id);
        await db.from("game_sessions").update({
          pot: 0,
          current_player_index: null,
          game_state: { ...gameState, phase: "showdown", winner: winner.user_id },
        }).eq("id", sessionId);

        return new Response(JSON.stringify({ success: true, phase: "showdown", winner: winner.user_id }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Advance turn
      const nextIdx = getNextPlayerIndex(currentIndex);
      await db.from("game_players").update({ is_current: true }).eq("id", players[nextIdx].id);
      await db.from("game_sessions").update({ current_player_index: nextIdx }).eq("id", sessionId);

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ---- CALL ----
    if (action === "call") {
      const callAmount = currentBet - Number(currentPlayer.bet);
      if (callAmount <= 0) throw new Error("Nothing to call, use check");
      if (callAmount > Number(currentPlayer.chips)) throw new Error("Not enough chips to call");

      const newChips = Number(currentPlayer.chips) - callAmount;
      const newBet = Number(currentPlayer.bet) + callAmount;
      const newPot = Number(session.pot) + callAmount;

      await db.from("game_players").update({ chips: newChips, bet: newBet, is_current: false }).eq("id", currentPlayer.id);

      const nextIdx = getNextPlayerIndex(currentIndex);
      await db.from("game_players").update({ is_current: true }).eq("id", players[nextIdx].id);
      await db.from("game_sessions").update({ pot: newPot, current_player_index: nextIdx }).eq("id", sessionId);

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ---- RAISE ----
    if (action === "raise") {
      const raiseAmount = Number(amount);
      if (!raiseAmount || raiseAmount < minBet) throw new Error(`Raise must be at least ${minBet}`);
      
      const totalBet = currentBet + raiseAmount;
      const toDeduct = totalBet - Number(currentPlayer.bet);
      if (toDeduct > Number(currentPlayer.chips)) throw new Error("Not enough chips");

      const newChips = Number(currentPlayer.chips) - toDeduct;
      const newPot = Number(session.pot) + toDeduct;

      await db.from("game_players").update({ chips: newChips, bet: totalBet, is_current: false }).eq("id", currentPlayer.id);

      const nextIdx = getNextPlayerIndex(currentIndex);
      await db.from("game_players").update({ is_current: true }).eq("id", players[nextIdx].id);
      await db.from("game_sessions").update({
        pot: newPot,
        current_player_index: nextIdx,
        game_state: { ...gameState, currentBet: totalBet },
      }).eq("id", sessionId);

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ---- CHECK ----
    if (action === "check") {
      if (currentBet > Number(currentPlayer.bet)) {
        throw new Error("Cannot check, there is a bet to match");
      }

      await db.from("game_players").update({ is_current: false }).eq("id", currentPlayer.id);

      const nextIdx = getNextPlayerIndex(currentIndex);
      await db.from("game_players").update({ is_current: true }).eq("id", players[nextIdx].id);
      await db.from("game_sessions").update({ current_player_index: nextIdx }).eq("id", sessionId);

      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ---- SHOW (Showdown) ----
    if (action === "show") {
      const activePlayers = players.filter((p: any) => !p.has_folded);
      if (activePlayers.length < 2) throw new Error("Not enough players for showdown");

      // Compare hands
      let bestPlayer = activePlayers[0];
      let bestHand: Card[] = typeof bestPlayer.hand === "string" ? JSON.parse(bestPlayer.hand) : bestPlayer.hand;

      for (let i = 1; i < activePlayers.length; i++) {
        const hand: Card[] = typeof activePlayers[i].hand === "string"
          ? JSON.parse(activePlayers[i].hand)
          : activePlayers[i].hand;
        if (compareHands(hand, bestHand) > 0) {
          bestPlayer = activePlayers[i];
          bestHand = hand;
        }
      }

      // Award pot to winner
      const winnerChips = Number(bestPlayer.chips) + Number(session.pot);
      await db.from("game_players").update({ chips: winnerChips }).eq("id", bestPlayer.id);

      // Reset all players' is_current
      for (const p of players) {
        await db.from("game_players").update({ is_current: false }).eq("id", p.id);
      }

      // Update session to showdown
      await db.from("game_sessions").update({
        pot: 0,
        current_player_index: null,
        game_state: { ...gameState, phase: "showdown", winner: bestPlayer.user_id },
      }).eq("id", sessionId);

      return new Response(
        JSON.stringify({ success: true, phase: "showdown", winner: bestPlayer.user_id }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    throw new Error(`Unknown action: ${action}`);
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
