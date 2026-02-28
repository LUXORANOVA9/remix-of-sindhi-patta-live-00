import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';
import { formatChips } from '@/lib/gameLogic';
import { Coins, Users } from 'lucide-react';

interface TableInfo {
  id: string;
  name: string;
  min_buy_in: number;
  max_buy_in: number;
  small_blind: number;
  big_blind: number;
  max_players: number;
}

interface JoinTableDialogProps {
  table: TableInfo | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function JoinTableDialog({ table, open, onOpenChange }: JoinTableDialogProps) {
  const navigate = useNavigate();
  const { wallet, refreshUserData } = useAuth();
  const [buyIn, setBuyIn] = useState(0);
  const [isJoining, setIsJoining] = useState(false);

  const minBuyIn = Number(table?.min_buy_in || 1000);
  const maxBuyIn = Math.min(Number(table?.max_buy_in || 10000), Number(wallet?.available || 0));

  // Reset buy-in when table changes
  const effectiveBuyIn = Math.max(minBuyIn, Math.min(buyIn || minBuyIn, maxBuyIn));

  const handleJoin = async () => {
    if (!table) return;
    setIsJoining(true);

    try {
      const { data, error } = await supabase.functions.invoke('game-action', {
        body: { action: 'join', tableId: table.id, buyIn: effectiveBuyIn },
      });

      if (error) throw error;
      if (data?.error) throw new Error(data.error);

      toast.success(`Joined ${table.name}!`);
      await refreshUserData();
      onOpenChange(false);
      navigate(`/game/${table.id}`);
    } catch (err: any) {
      toast.error(err.message || 'Failed to join table');
    } finally {
      setIsJoining(false);
    }
  };

  if (!table) return null;

  const canAfford = Number(wallet?.available || 0) >= minBuyIn;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Coins className="w-5 h-5 text-gold" />
            Join {table.name}
          </DialogTitle>
          <DialogDescription>
            Choose your buy-in amount to sit at this table.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6 py-4">
          {/* Table info */}
          <div className="grid grid-cols-2 gap-4 p-4 rounded-xl bg-card/50 border border-border/50">
            <div>
              <p className="text-xs text-muted-foreground">Blinds</p>
              <p className="text-sm font-bold">{formatChips(Number(table.small_blind))} / {formatChips(Number(table.big_blind))}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Buy-in Range</p>
              <p className="text-sm font-bold">{formatChips(minBuyIn)} - {formatChips(Number(table.max_buy_in))}</p>
            </div>
          </div>

          {/* Wallet balance */}
          <div className="flex items-center justify-between p-3 rounded-lg bg-gold/10 border border-gold/30">
            <span className="text-sm text-muted-foreground">Your Balance</span>
            <span className="font-bold text-gold">{formatChips(Number(wallet?.available || 0))}</span>
          </div>

          {!canAfford ? (
            <div className="text-center text-destructive text-sm">
              Insufficient balance. Minimum buy-in is {formatChips(minBuyIn)}.
            </div>
          ) : (
            <>
              {/* Buy-in slider */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label>Buy-in Amount</Label>
                  <span className="text-lg font-bold text-gold">{formatChips(effectiveBuyIn)}</span>
                </div>
                <Slider
                  value={[effectiveBuyIn]}
                  onValueChange={([v]) => setBuyIn(v)}
                  min={minBuyIn}
                  max={maxBuyIn}
                  step={Math.max(1, Math.floor(minBuyIn / 10))}
                  className="w-full"
                />
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>{formatChips(minBuyIn)}</span>
                  <span>{formatChips(maxBuyIn)}</span>
                </div>
              </div>

              <Button
                variant="gold"
                className="w-full"
                onClick={handleJoin}
                disabled={isJoining}
              >
                {isJoining ? 'Joining...' : `Join for ${formatChips(effectiveBuyIn)}`}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
