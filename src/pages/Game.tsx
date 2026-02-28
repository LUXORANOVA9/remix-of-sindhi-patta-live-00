import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { GameTable } from '@/components/game/GameTable';
import { BettingControls } from '@/components/game/BettingControls';
import { GameChat } from '@/components/game/GameChat';
import { Button } from '@/components/ui/button';
import { useGameSession } from '@/hooks/useGameSession';
import { useAuth } from '@/contexts/AuthContext';
import { formatChips } from '@/lib/gameLogic';
import { 
  ArrowLeft, MessageSquare, Settings, Volume2, VolumeX, Users, Clock, Play
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useIsMobile } from '@/hooks/use-mobile';
import { toast } from 'sonner';

export default function Game() {
  const { tableId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [isMuted, setIsMuted] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [timer, setTimer] = useState(30);
  const isMobile = useIsMobile();

  const { gameState, sessionId, isLoading, performAction } = useGameSession(tableId);

  // Lock body scroll on mobile
  useEffect(() => {
    if (isMobile) {
      document.body.style.overflow = 'hidden';
      return () => { document.body.style.overflow = ''; };
    }
  }, [isMobile]);

  const userPlayer = gameState?.players.find(p => p.id === user?.id);
  const isUserTurn = gameState
    ? gameState.players[gameState.currentPlayerIndex]?.id === user?.id
    : false;

  // Timer countdown
  useEffect(() => {
    if (gameState?.phase === 'betting' && isUserTurn) {
      setTimer(30);
      const interval = setInterval(() => {
        setTimer(t => {
          if (t <= 1) {
            performAction('fold').catch(() => {});
            return 30;
          }
          return t - 1;
        });
      }, 1000);
      return () => clearInterval(interval);
    }
  }, [gameState?.phase, isUserTurn, gameState?.currentPlayerIndex]);

  const handleFold = () => performAction('fold');
  const handleCall = () => performAction('call');
  const handleRaise = (amount: number) => performAction('raise', { amount });
  const handleCheck = () => performAction('check');

  const handleDeal = () => performAction('deal');
  const handleShow = () => performAction('show');

  const handleLeave = async () => {
    try {
      await performAction('leave');
      navigate('/lobby');
    } catch {
      navigate('/lobby');
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-gold/30 border-t-gold rounded-full animate-spin mx-auto mb-4" />
          <p className="text-muted-foreground">Loading game...</p>
        </div>
      </div>
    );
  }

  if (!gameState) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <p className="text-muted-foreground mb-4">No active session found for this table.</p>
          <Button variant="gold" onClick={() => navigate('/lobby')}>Back to Lobby</Button>
        </div>
      </div>
    );
  }

  const currentBet = (gameState as any).currentBet || 0;
  const canCheck = currentBet <= (userPlayer?.bet || 0);

  return (
    <div className={cn(
      'bg-background relative',
      isMobile ? 'game-container' : 'min-h-screen overflow-hidden'
    )}>
      <div className="absolute inset-0 bg-gradient-to-b from-velvet/10 via-background to-background" />

      {/* Top bar */}
      <motion.div 
        className={cn(
          'absolute top-0 left-0 right-0 z-50 flex items-center justify-between safe-area-top',
          isMobile ? 'p-2' : 'p-4'
        )}
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
      >
        <div className="flex items-center gap-2 sm:gap-4">
          <Button variant="ghost" size="icon" onClick={handleLeave} className="rounded-full">
            <ArrowLeft className={cn(isMobile ? 'w-4 h-4' : 'w-5 h-5')} />
          </Button>
          
          <div className={cn('glass rounded-full flex items-center', isMobile ? 'px-2 py-1 gap-2' : 'px-4 py-2 gap-3')}>
            <div className="flex items-center gap-1 sm:gap-2">
              <Users className="w-3 h-3 sm:w-4 sm:h-4 text-muted-foreground" />
              <span className="text-xs sm:text-sm font-medium">{gameState.players.length}/6</span>
            </div>
            <div className="w-px h-3 sm:h-4 bg-border" />
            <div className="flex items-center gap-1 sm:gap-2">
              <span className="text-xs sm:text-sm text-muted-foreground">Pot:</span>
              <span className="text-xs sm:text-sm font-bold text-gold">{formatChips(gameState.pot)}</span>
            </div>
          </div>
        </div>

        {/* Timer */}
        {isUserTurn && gameState.phase === 'betting' && (
          <motion.div 
            className={cn(
              isMobile ? 'px-3 py-1 rounded-full flex items-center gap-1' : 'absolute left-1/2 -translate-x-1/2 px-6 py-2 rounded-full flex items-center gap-2',
              timer <= 10 ? 'bg-destructive/20 border-destructive' : 'bg-card/80',
              'border'
            )}
            initial={{ scale: 0 }} animate={{ scale: 1 }}
          >
            <Clock className={cn(isMobile ? 'w-3 h-3' : 'w-4 h-4', timer <= 10 ? 'text-destructive' : 'text-muted-foreground')} />
            <span className={cn('font-bold tabular-nums', isMobile ? 'text-xs' : 'text-base', timer <= 10 ? 'text-destructive' : 'text-foreground')}>
              {timer}s
            </span>
          </motion.div>
        )}

        <div className="flex items-center gap-1 sm:gap-2">
          {/* Deal button (when waiting) */}
          {gameState.phase === 'waiting' && gameState.players.length >= 2 && (
            <Button variant="gold" size="sm" onClick={handleDeal} className="gap-1">
              <Play className="w-4 h-4" /> Deal
            </Button>
          )}
          {/* Show button (when betting and enough rounds) */}
          {gameState.phase === 'betting' && isUserTurn && gameState.round > 0 && (
            <Button variant="outline" size="sm" onClick={handleShow} className="gap-1">
              Show
            </Button>
          )}
          <Button variant="ghost" size="icon" className={cn('rounded-full', isMobile && 'w-8 h-8')} onClick={() => setChatOpen(true)}>
            <MessageSquare className={cn(isMobile ? 'w-4 h-4' : 'w-5 h-5')} />
          </Button>
          <Button variant="ghost" size="icon" className={cn('rounded-full', isMobile && 'w-8 h-8')} onClick={() => setIsMuted(!isMuted)}>
            {isMuted ? <VolumeX className={cn(isMobile ? 'w-4 h-4' : 'w-5 h-5')} /> : <Volume2 className={cn(isMobile ? 'w-4 h-4' : 'w-5 h-5')} />}
          </Button>
          <Button variant="ghost" size="icon" className={cn('rounded-full', isMobile && 'w-8 h-8')}>
            <Settings className={cn(isMobile ? 'w-4 h-4' : 'w-5 h-5')} />
          </Button>
        </div>
      </motion.div>

      {/* Game table */}
      <div className={cn('pt-12 sm:pt-16', isMobile ? 'h-[calc(100dvh-180px)]' : 'h-screen pb-48')}>
        <GameTable gameState={gameState} currentUserId={user?.id} />
      </div>

      {/* Betting controls */}
      {userPlayer && !userPlayer.hasFolded && gameState.phase === 'betting' && (
        <BettingControls
          minBet={gameState.minBet}
          maxBet={gameState.maxBet}
          currentBet={currentBet}
          playerChips={userPlayer.chips}
          isPlayerTurn={isUserTurn}
          onFold={handleFold}
          onCall={handleCall}
          onRaise={handleRaise}
          onCheck={handleCheck}
          canCheck={canCheck}
        />
      )}

      {/* New round prompt after showdown */}
      {gameState.phase === 'showdown' && (
        <motion.div
          initial={{ y: 100, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          className="fixed bottom-0 left-0 right-0 p-6 flex justify-center bg-gradient-to-t from-background to-transparent"
        >
          <Button variant="gold" size="lg" onClick={handleDeal} className="gap-2">
            <Play className="w-5 h-5" /> Deal Next Round
          </Button>
        </motion.div>
      )}

      {/* Chat */}
      <GameChat sessionId={sessionId} open={chatOpen} onClose={() => setChatOpen(false)} />
    </div>
  );
}
