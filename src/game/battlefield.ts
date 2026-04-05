export type BattlefieldDummyId = 'dummy-1' | 'dummy-2' | 'dummy-3';

export type BattlefieldCardToken = {
    id: string;
    initials: string;
    type: 'payload' | 'modifier';
};

export type BattlefieldPlayerId = 'player-1';

export type BattlefieldPlayerState = {
    id: BattlefieldPlayerId;
    label: string;
    currentHp: number;
    maxHp: number;
    shield: number;
    isDead: boolean;
    canReceivePotions: boolean;
};

export type BattlefieldDummyState = {
    id: BattlefieldDummyId;
    label: string;
    currentHp: number;
    maxHp: number;
    isDead: boolean;
    isSelected: boolean;
    stackedCards: BattlefieldCardToken[];
};

export type BattlefieldSnapshot = {
    allEnemiesDefeated: boolean;
    player: BattlefieldPlayerState;
    dummies: BattlefieldDummyState[];
};

export type BattleAttackAnimationRequest = {
    attackId: string;
    attackerId: 'player';
    targetId: BattlefieldDummyId;
    cardIds: string[];
    payloadCardId: string | null;
    modifierCardIds: string[];
    hitCount: number;
    totalDamage: number;
    defeated: boolean;
    timings?: {
        lungeMs?: number;
        impactMs?: number;
        returnMs?: number;
    };
    effects?: {
        slash?: boolean;
        hitFlash?: boolean;
        cameraShake?: boolean;
    };
};
