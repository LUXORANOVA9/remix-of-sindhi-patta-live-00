import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { X, Send, MessageSquare } from 'lucide-react';
import { useIsMobile } from '@/hooks/use-mobile';

interface ChatMessage {
  id: string;
  user_id: string;
  message: string;
  created_at: string;
  profile?: { display_name: string | null; avatar_url: string | null };
}

interface GameChatProps {
  sessionId: string | null;
  open: boolean;
  onClose: () => void;
}

export function GameChat({ sessionId, open, onClose }: GameChatProps) {
  const { user } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [profiles, setProfiles] = useState<Record<string, any>>({});
  const scrollRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();

  // Fetch existing messages
  useEffect(() => {
    if (!sessionId || !open) return;

    const fetchMessages = async () => {
      const { data } = await supabase
        .from('game_chat')
        .select('*')
        .eq('session_id', sessionId)
        .order('created_at', { ascending: true })
        .limit(100);

      if (data) {
        setMessages(data);
        // Fetch profiles
        const userIds = [...new Set(data.map((m: any) => m.user_id))];
        if (userIds.length > 0) {
          const { data: profs } = await supabase
            .from('profiles')
            .select('user_id, display_name, avatar_url')
            .in('user_id', userIds);
          if (profs) {
            const map: Record<string, any> = {};
            profs.forEach((p: any) => { map[p.user_id] = p; });
            setProfiles(map);
          }
        }
      }
    };

    fetchMessages();

    // Subscribe to new messages
    const channel = supabase
      .channel(`chat-${sessionId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'game_chat',
        filter: `session_id=eq.${sessionId}`,
      }, async (payload) => {
        const newMsg = payload.new as ChatMessage;
        setMessages(prev => [...prev, newMsg]);
        // Fetch profile if missing
        if (!profiles[newMsg.user_id]) {
          const { data } = await supabase
            .from('profiles')
            .select('user_id, display_name, avatar_url')
            .eq('user_id', newMsg.user_id)
            .single();
          if (data) {
            setProfiles(prev => ({ ...prev, [data.user_id]: data }));
          }
        }
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [sessionId, open]);

  // Auto scroll
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const handleSend = async () => {
    if (!input.trim() || !sessionId || !user) return;
    const msg = input.trim();
    setInput('');

    await supabase.from('game_chat').insert({
      session_id: sessionId,
      user_id: user.id,
      message: msg,
    });
  };

  if (!open) return null;

  return (
    <motion.div
      initial={{ x: '100%' }}
      animate={{ x: 0 }}
      exit={{ x: '100%' }}
      transition={{ type: 'spring', damping: 25 }}
      className={cn(
        'fixed top-0 right-0 bottom-0 z-50 flex flex-col',
        'bg-background/95 backdrop-blur-xl border-l border-border/50',
        isMobile ? 'w-full' : 'w-80'
      )}
    >
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-border/50">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-gold" />
          <span className="font-semibold">Chat</span>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose}>
          <X className="w-4 h-4" />
        </Button>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.map((msg) => {
          const profile = profiles[msg.user_id];
          const isOwn = msg.user_id === user?.id;
          return (
            <div key={msg.id} className={cn('flex gap-2', isOwn && 'flex-row-reverse')}>
              <Avatar className="w-7 h-7 shrink-0">
                <AvatarImage src={profile?.avatar_url} />
                <AvatarFallback className="text-[10px] bg-secondary">
                  {(profile?.display_name || '?').slice(0, 2).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div className={cn(
                'max-w-[70%] rounded-xl px-3 py-2 text-sm',
                isOwn ? 'bg-gold/20 text-foreground' : 'bg-card border border-border/50'
              )}>
                {!isOwn && (
                  <p className="text-[10px] text-muted-foreground mb-0.5">
                    {profile?.display_name || 'Player'}
                  </p>
                )}
                <p>{msg.message}</p>
              </div>
            </div>
          );
        })}
        {messages.length === 0 && (
          <p className="text-center text-muted-foreground text-sm py-8">No messages yet</p>
        )}
      </div>

      {/* Input */}
      <div className="p-4 border-t border-border/50">
        <form
          onSubmit={(e) => { e.preventDefault(); handleSend(); }}
          className="flex gap-2"
        >
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Type a message..."
            className="flex-1"
          />
          <Button type="submit" variant="gold" size="icon" disabled={!input.trim()}>
            <Send className="w-4 h-4" />
          </Button>
        </form>
      </div>
    </motion.div>
  );
}
