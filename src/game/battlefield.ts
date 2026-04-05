export type BattlefieldCardToken = {
    id: string;
    initials: string;
    type: 'payload' | 'modifier';
};

export type BattlefieldDummyState = {
    id: string;
    label: string;
    currentHp: number;
    maxHp: number;
    isDead: boolean;
    isSelected: boolean;
    stackedCards: BattlefieldCardToken[];
};

export type BattlefieldSnapshot = {
    allEnemiesDefeated: boolean;
    dummies: BattlefieldDummyState[];
};
