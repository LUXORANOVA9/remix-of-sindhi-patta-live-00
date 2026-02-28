
-- Enable realtime for game tables
ALTER PUBLICATION supabase_realtime ADD TABLE public.game_sessions;
ALTER PUBLICATION supabase_realtime ADD TABLE public.game_players;
ALTER PUBLICATION supabase_realtime ADD TABLE public.game_tables;

-- Create game_chat table
CREATE TABLE public.game_chat (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.game_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.game_chat ENABLE ROW LEVEL SECURITY;

-- Players in the session can read chat
CREATE POLICY "Players can read session chat"
ON public.game_chat FOR SELECT
TO authenticated
USING (is_player_in_session(auth.uid(), session_id));

-- Players in the session can send chat
CREATE POLICY "Players can send session chat"
ON public.game_chat FOR INSERT
TO authenticated
WITH CHECK (auth.uid() = user_id AND is_player_in_session(auth.uid(), session_id));

-- Enable realtime on chat
ALTER PUBLICATION supabase_realtime ADD TABLE public.game_chat;

-- Allow authenticated users to INSERT into game_players (joining a table)
CREATE POLICY "Players can join game sessions"
ON public.game_players FOR INSERT
TO authenticated
WITH CHECK (auth.uid() = user_id);

-- Allow authenticated users to create game sessions
CREATE POLICY "Players can create game sessions"
ON public.game_sessions FOR INSERT
TO authenticated
WITH CHECK (auth.uid() IS NOT NULL);

-- Allow game_sessions UPDATE for players in the session (needed for realtime game actions via edge function with service role, but also for status)
CREATE POLICY "Players can update sessions they are in"
ON public.game_sessions FOR UPDATE
TO authenticated
USING (is_player_in_session(auth.uid(), id));
