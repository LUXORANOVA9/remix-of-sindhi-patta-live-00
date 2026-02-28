import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import type { GameState, Player, Card } from '@/lib/gameLogic';
import { toast } from 'sonner';

interface GameSessionData {
  gameState: GameState | null;
  sessionId: string | null;
  isLoading: boolean;
  error: string | null;
  performAction: (action: string, payload?: Record<string, any>) => Promise<any>;
  joinTable: (tableId: string, buyIn: number, seatPosition?: number) => Promise<string | null>;
  leaveTable: () => Promise<void>;
}

export function useGameSession(tableId: string | undefined): GameSessionData {
  const { user } = useAuth();
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionData, setSessionData] = useState<any>(null);
  const [playersData, setPlayersData] = useState<any[]>([]);
  const [profiles, setProfiles] = useState<Record<string, any>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Fetch session for table
  const fetchSession = useCallback(async () => {
    if (!tableId) return;
    try {
      const { data: session } = await supabase
        .from('game_sessions')
        .select('*')
        .eq('game_table_id', tableId)
        .in('status', ['waiting', 'playing'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (session) {
        setSessionId(session.id);
        setSessionData(session);
        await fetchPlayers(session.id);
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setIsLoading(false);
    }
  }, [tableId]);

  // Fetch players for session
  const fetchPlayers = async (sid: string) => {
    const { data: players } = await supabase
      .from('game_players')
      .select('*')
      .eq('game_session_id', sid)
      .order('seat_position', { ascending: true });

    if (players) {
      setPlayersData(players);
      // Fetch profiles for all players
      const userIds = players.map((p: any) => p.user_id);
      if (userIds.length > 0) {
        const { data: profs } = await supabase
          .from('profiles')
          .select('user_id, display_name, avatar_url, username')
          .in('user_id', userIds);
        if (profs) {
          const map: Record<string, any> = {};
          profs.forEach((p: any) => { map[p.user_id] = p; });
          setProfiles(map);
        }
      }
    }
  };

  // Initial fetch
  useEffect(() => {
    fetchSession();
  }, [fetchSession]);

  // Subscribe to realtime updates
  useEffect(() => {
    if (!sessionId) return;

    const sessionChannel = supabase
      .channel(`session-${sessionId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'game_sessions',
        filter: `id=eq.${sessionId}`,
      }, (payload) => {
        if (payload.new) {
          setSessionData(payload.new);
        }
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'game_players',
        filter: `game_session_id=eq.${sessionId}`,
      }, async (payload) => {
        // Re-fetch all players on any change
        await fetchPlayers(sessionId);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(sessionChannel);
    };
  }, [sessionId]);

  // Build GameState from DB data
  const gameState: GameState | null = sessionData ? (() => {
    const gs = (sessionData.game_state as any) || {};
    const phase = gs.phase || 'waiting';

    const players: Player[] = playersData.map((p: any) => {
      const profile = profiles[p.user_id];
      const isOwn = p.user_id === user?.id;

      // Parse hand - only show own hand unless showdown
      let hand: Card[] = [];
      if (isOwn || phase === 'showdown') {
        try {
          hand = typeof p.hand === 'string' ? JSON.parse(p.hand) : (p.hand || []);
        } catch { hand = []; }
      }

      return {
        id: p.user_id,
        name: profile?.display_name || profile?.username || 'Player',
        avatar: profile?.avatar_url || undefined,
        chips: Number(p.chips),
        hand,
        isCurrent: p.is_current,
        hasFolded: p.has_folded,
        bet: Number(p.bet),
        isDealer: playersData.indexOf(p) === sessionData.dealer_index,
      };
    });

    return {
      id: sessionData.id,
      phase: phase as GameState['phase'],
      players,
      pot: Number(sessionData.pot),
      communityCards: [],
      currentPlayerIndex: sessionData.current_player_index ?? 0,
      dealerIndex: sessionData.dealer_index,
      minBet: Number(gs.minBet || 10),
      maxBet: Number(gs.maxBet || 5000),
      round: sessionData.round,
    };
  })() : null;

  // Call edge function
  const performAction = async (action: string, payload: Record<string, any> = {}) => {
    try {
      const { data, error } = await supabase.functions.invoke('game-action', {
        body: { action, sessionId, ...payload },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data;
    } catch (err: any) {
      toast.error(err.message || 'Action failed');
      throw err;
    }
  };

  const joinTable = async (tid: string, buyIn: number, seatPosition?: number): Promise<string | null> => {
    try {
      const { data, error } = await supabase.functions.invoke('game-action', {
        body: { action: 'join', tableId: tid, buyIn, seatPosition },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      const sid = data.sessionId;
      setSessionId(sid);
      await fetchSession();
      return sid;
    } catch (err: any) {
      toast.error(err.message || 'Failed to join table');
      return null;
    }
  };

  const leaveTable = async () => {
    if (!sessionId) return;
    try {
      await performAction('leave');
      setSessionId(null);
      setSessionData(null);
      setPlayersData([]);
    } catch {}
  };

  return { gameState, sessionId, isLoading, error, performAction, joinTable, leaveTable };
}
