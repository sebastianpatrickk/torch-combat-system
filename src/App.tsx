import type { CSSProperties, DragEvent } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
    advanceBattleSession,
    createBattleSession,
    ensurePayloadVisible,
    getCurrentElixirPhase,
    getVisibleHandCardIds,
    MAX_BATTLE_ENERGY,
    MAX_VISIBLE_HAND_SIZE,
    playBattleCards,
    type BattleSession
} from './battle';
import { applyDamageToEnemy, resolveStackDamage, type BattleEnemyState, type AppliedDamageResult, type ResolvedStackDamage } from './combat';
import { classDomains, combatCardMap, combatCards, type CombatCard } from './cards';
import { EventBus } from './game/EventBus';
import type { BattleAttackAnimationRequest, BattlefieldDummyId, BattlefieldPlayerId, BattlefieldSnapshot } from './game/battlefield';
import { PhaserGame } from './PhaserGame';

const MAX_DECK_SIZE = 8;
const BATTLE_TICK_MS = 100;
const cardTypeFilters = ['all', 'payload', 'modifier'] as const;
const TRAINING_DUMMY_IDS = ['dummy-1', 'dummy-2', 'dummy-3'] as const;
const MAX_TARGET_PAYLOADS = 1;
const MAX_TARGET_MODIFIERS = 2;
const TRAINING_DUMMY_MAX_HP = 100;
const PLAYER_MAX_HP = 100;
const MAX_PLAYER_SHIELD = PLAYER_MAX_HP;

type CardTypeFilter = (typeof cardTypeFilters)[number];
type TrainingDummyId = BattlefieldDummyId;
type BattleTargetStacks = Record<TrainingDummyId, string[]>;
type BattleEnemies = Record<TrainingDummyId, BattleEnemyState>;
type BattlePlayerState = {
    id: BattlefieldPlayerId;
    label: string;
    currentHp: number;
    maxHp: number;
    shield: number;
    isDead: boolean;
};
type PotionId = 'healing-potion' | 'shield-potion';
type PotionDefinition = {
    id: PotionId;
    name: string;
    shortLabel: string;
    description: string;
    effectLabel: string;
    kind: 'heal' | 'shield';
    amount: number;
};
type BattlePotionInventory = Record<PotionId, number>;
type PendingBattleAttack = {
    attackId: string;
    attackNow: number;
    targetId: TrainingDummyId;
    targetLabel: string;
    queuedCardIds: string[];
    resolvedDamage: ResolvedStackDamage;
    appliedDamage: AppliedDamageResult;
    combatLogEntries: string[];
    impactApplied: boolean;
};

const POTION_DEFINITIONS: Record<PotionId, PotionDefinition> = {
    'healing-potion': {
        id: 'healing-potion',
        name: 'Healing Potion',
        shortLabel: 'HP',
        description: 'Restore health to a friendly target.',
        effectLabel: '+30 HP',
        kind: 'heal',
        amount: 30
    },
    'shield-potion': {
        id: 'shield-potion',
        name: 'Shield Potion',
        shortLabel: 'SH',
        description: 'Add a temporary shield buffer.',
        effectLabel: '+25 Shield',
        kind: 'shield',
        amount: 25
    }
};

const createInitialPotionInventory = (): BattlePotionInventory => ({
    'healing-potion': 2,
    'shield-potion': 1
});

const TRAINING_DUMMIES: ReadonlyArray<{
    id: TrainingDummyId;
    label: string;
    healthLabel: string;
    style: CSSProperties;
}> = [
    {
        id: 'dummy-1',
        label: 'Dummy 1',
        healthLabel: '100/100',
        style: { left: '64%', top: '18%' }
    },
    {
        id: 'dummy-2',
        label: 'Dummy 2',
        healthLabel: '100/100',
        style: { left: '80%', top: '41%' }
    },
    {
        id: 'dummy-3',
        label: 'Dummy 3',
        healthLabel: '100/100',
        style: { left: '66%', top: '59%' }
    }
] as const;

const DEFAULT_TRAINING_DUMMY_ID: TrainingDummyId = 'dummy-1';

const createEmptyTargetStacks = (): BattleTargetStacks => ({
    'dummy-1': [],
    'dummy-2': [],
    'dummy-3': []
});

const createInitialBattleEnemies = (): BattleEnemies => {
    return TRAINING_DUMMIES.reduce((enemies, dummy) => {
        enemies[dummy.id] = {
            id: dummy.id,
            label: dummy.label,
            maxHp: TRAINING_DUMMY_MAX_HP,
            currentHp: TRAINING_DUMMY_MAX_HP,
            isDead: false
        };

        return enemies;
    }, {} as BattleEnemies);
};

const createInitialBattlePlayer = (): BattlePlayerState => ({
    id: 'player-1',
    label: 'YOU',
    currentHp: PLAYER_MAX_HP,
    maxHp: PLAYER_MAX_HP,
    shield: 0,
    isDead: false
});

const formatDomainName = (domain: string) => {
    return domain.charAt(0).toUpperCase() + domain.slice(1);
};

const formatTypeName = (type: CombatCard['type']) => {
    return type === 'payload' ? 'Payload' : 'Modifier';
};

const formatFilterLabel = (filter: CardTypeFilter) => {
    return filter === 'all' ? 'All' : formatTypeName(filter);
};

const formatEnergy = (energy: number) => {
    const roundedEnergy = Math.round(energy * 10) / 10;

    return Number.isInteger(roundedEnergy) ? String(roundedEnergy) : roundedEnergy.toFixed(1);
};

const formatCooldown = (milliseconds: number | null) => {
    if (milliseconds === null) {
        return 'Ready';
    }

    return `${(milliseconds / 1000).toFixed(1)}s`;
};

const formatBattleTime = (elapsedMs: number) => {
    const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;

    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
};

const getTrainingDummyLabel = (targetId: TrainingDummyId) => {
    return TRAINING_DUMMIES.find((dummy) => dummy.id === targetId)?.label ?? 'Training Dummy';
};

const getFirstAliveTargetId = (battleEnemies: BattleEnemies) => {
    return TRAINING_DUMMY_IDS.find((targetId) => !battleEnemies[targetId].isDead) ?? null;
};

const formatCardDetails = (card: CombatCard) => {
    if (card.type === 'payload') {
        return Object.entries(card.effect)
            .map(([key, value]) => `${key}: ${value}`)
            .join(' • ');
    }

    return Object.entries(card.modifier)
        .map(([key, value]) => `${key}: ${value}`)
        .join(' • ');
};

const buildCombatLogEntries = (
    targetLabel: string,
    resolvedDamage: ResolvedStackDamage,
    appliedDamage: AppliedDamageResult
) => {
    const entries: string[] = [];
    const detailParts: string[] = [];

    if (resolvedDamage.hitCount > 1) {
        detailParts.push(`${resolvedDamage.hitCount} hits`);
    }

    if (Math.abs(resolvedDamage.damageMultiplier - 1) > 0.001) {
        detailParts.push(`x${resolvedDamage.damageMultiplier.toFixed(2)}`);
    }

    if (resolvedDamage.payloadCard !== null) {
        const detailText = detailParts.length > 0 ? ` (${detailParts.join(', ')})` : '';

        if (appliedDamage.actualDamage > 0) {
            entries.push(
                `${resolvedDamage.payloadCard.name} hit ${targetLabel} for ${appliedDamage.actualDamage} damage${detailText}${appliedDamage.defeated ? ' and defeated it' : ''}.`
            );
        } else {
            entries.push(`${resolvedDamage.payloadCard.name} dealt no damage to ${targetLabel}${detailText}.`);
        }
    }

    const ignoredTypes = [...resolvedDamage.ignoredEffectTypes, ...resolvedDamage.ignoredModifierTypes];

    if (ignoredTypes.length > 0) {
        entries.push(`Ignored extras: ${ignoredTypes.join(', ')}.`);
    }

    return entries;
};

const buildBattlefieldSnapshot = (
    battlePlayer: BattlePlayerState,
    battleEnemies: BattleEnemies,
    battleTargetStacks: BattleTargetStacks,
    selectedTargetId: TrainingDummyId,
    allEnemiesDefeated: boolean
): BattlefieldSnapshot => {
    return {
        allEnemiesDefeated,
        player: {
            id: battlePlayer.id,
            label: battlePlayer.label,
            currentHp: battlePlayer.currentHp,
            maxHp: battlePlayer.maxHp,
            shield: battlePlayer.shield,
            isDead: battlePlayer.isDead,
            canReceivePotions: !battlePlayer.isDead
        },
        dummies: TRAINING_DUMMIES.map((dummy) => ({
            id: dummy.id,
            label: dummy.label,
            currentHp: battleEnemies[dummy.id].currentHp,
            maxHp: battleEnemies[dummy.id].maxHp,
            isDead: battleEnemies[dummy.id].isDead,
            isSelected: selectedTargetId === dummy.id,
            stackedCards: battleTargetStacks[dummy.id].flatMap((cardId) => {
                const card = combatCardMap.get(cardId);

                return card ? [{
                    id: card.id,
                    initials: getCardInitials(card.name),
                    type: card.type
                }] : [];
            })
        }))
    };
};

const getCardInitials = (cardName: string) => {
    const words = cardName
        .split(/\s+/)
        .map((word) => word.trim())
        .filter(Boolean);

    if (words.length >= 2) {
        return `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase();
    }

    return cardName.slice(0, 2).toUpperCase();
};

const applyPotionToPlayer = (player: BattlePlayerState, potionId: PotionId) => {
    const potion = POTION_DEFINITIONS[potionId];

    if (player.isDead) {
        return {
            player,
            consumed: false,
            logEntry: `${potion.name} fizzled.`
        };
    }

    if (potion.kind === 'heal') {
        const healedAmount = Math.max(0, Math.min(potion.amount, player.maxHp - player.currentHp));

        if (healedAmount === 0) {
            return {
                player,
                consumed: false,
                logEntry: `${player.label} is already at full health.`
            };
        }

        return {
            player: {
                ...player,
                currentHp: Math.min(player.maxHp, player.currentHp + healedAmount)
            },
            consumed: true,
            logEntry: `${player.label} restored ${healedAmount} HP with ${potion.name}.`
        };
    }

    const shieldAdded = Math.max(0, Math.min(potion.amount, MAX_PLAYER_SHIELD - player.shield));

    if (shieldAdded === 0) {
        return {
            player,
            consumed: false,
            logEntry: `${player.label}'s shield is already full.`
        };
    }

    return {
        player: {
            ...player,
            shield: Math.min(MAX_PLAYER_SHIELD, player.shield + shieldAdded)
        },
        consumed: true,
        logEntry: `${player.label} gained ${shieldAdded} shield from ${potion.name}.`
    };
};

const getCardToneClasses = (card: CombatCard) => {
    return card.type === 'payload'
        ? 'bg-[#fcf3d7] text-black'
        : 'bg-[#e6edf9] text-black';
};

const getStackedTargetId = (battleTargetStacks: BattleTargetStacks) => {
    return TRAINING_DUMMY_IDS.find((targetId) => battleTargetStacks[targetId].length > 0) ?? null;
};

const getCardTargetId = (battleTargetStacks: BattleTargetStacks, cardId: string) => {
    return TRAINING_DUMMY_IDS.find((targetId) => battleTargetStacks[targetId].includes(cardId)) ?? null;
};

const getTargetStackCounts = (cardIds: string[]) => {
    return cardIds.reduce((counts, cardId) => {
        const card = combatCardMap.get(cardId);

        if (!card) {
            return counts;
        }

        if (card.type === 'payload') {
            return {
                ...counts,
                payloads: counts.payloads + 1
            };
        }

        return {
            ...counts,
            modifiers: counts.modifiers + 1
        };
    }, { payloads: 0, modifiers: 0 });
};

const orderTargetStack = (cardIds: string[]) => {
    const payloadCardIds = cardIds.filter((cardId) => combatCardMap.get(cardId)?.type === 'payload');
    const modifierCardIds = cardIds.filter((cardId) => combatCardMap.get(cardId)?.type === 'modifier');

    return [...payloadCardIds.slice(0, MAX_TARGET_PAYLOADS), ...modifierCardIds.slice(0, MAX_TARGET_MODIFIERS)];
};

const canAddCardToTargetStack = (cardIds: string[], card: CombatCard) => {
    const dedupedCardIds = orderTargetStack([...new Set(cardIds)]);
    const counts = getTargetStackCounts(dedupedCardIds);

    if (dedupedCardIds.length >= MAX_TARGET_PAYLOADS + MAX_TARGET_MODIFIERS) {
        return false;
    }

    if (card.type === 'payload') {
        return counts.payloads < MAX_TARGET_PAYLOADS;
    }

    return counts.modifiers < MAX_TARGET_MODIFIERS;
};

type CardButtonProps = {
    card: CombatCard;
    isSelected: boolean;
    isDisabled: boolean;
    onClick: (cardId: string) => void;
};

function CardButton({ card, isSelected, isDisabled, onClick }: CardButtonProps)
{
    return (
        <button
            type="button"
            onClick={() => onClick(card.id)}
            disabled={isDisabled}
            className={`flex h-full flex-col gap-3 border-[3px] border-black p-4 text-left ${
                isSelected ? 'bg-stone-200 shadow-[inset_0_0_0_2px_#000000]' : 'bg-white'
            } ${
                isDisabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'
            }`}
            aria-pressed={isSelected}
        >
            <div className="flex items-start justify-between gap-3">
                <div>
                    <div className="text-xl font-semibold">{card.name}</div>
                    <div className="text-xs font-semibold uppercase tracking-[0.2em]">
                        {formatDomainName(card.domain)} · {formatTypeName(card.type)}
                    </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                    {isSelected ? (
                        <div className="border-2 border-current px-2 py-1 text-xs font-semibold uppercase">
                            Selected
                        </div>
                    ) : null}
                    <div className="border-2 border-current px-2 py-1 text-sm font-semibold">
                        {card.energy} EN
                    </div>
                </div>
            </div>

            <div className="text-sm leading-6">{formatCardDetails(card)}</div>

            <div className="mt-auto flex flex-wrap gap-2">
                {card.tags.map((tag) => (
                    <span key={tag} className="border-2 border-current px-2 py-1 text-xs font-semibold uppercase">
                        {tag}
                    </span>
                ))}
            </div>
        </button>
    );
}

type BattleTokenCardProps = {
    card: CombatCard;
    isPlayable: boolean;
    isAssigned: boolean;
    onClick: (cardId: string) => void;
    onDragStart: (event: DragEvent<HTMLButtonElement>, cardId: string) => void;
};

function BattleTokenCard({ card, isPlayable, isAssigned, onClick, onDragStart }: BattleTokenCardProps)
{
    const isInteractive = isPlayable || isAssigned;

    return (
        <button
            type="button"
            draggable={isPlayable}
            onClick={() => {
                if (isInteractive) {
                    onClick(card.id);
                }
            }}
            onDragStart={(event) => {
                if (!isPlayable) {
                    event.preventDefault();
                    return;
                }

                onDragStart(event, card.id);
            }}
            aria-pressed={isAssigned}
            className={`group relative flex h-[116px] w-[96px] shrink-0 flex-col justify-between overflow-visible border-[3px] border-black p-2 text-left transition-transform ${
                getCardToneClasses(card)
            } ${
                isInteractive ? 'cursor-pointer hover:-translate-y-1' : 'cursor-not-allowed opacity-45'
            } ${isAssigned ? 'shadow-[inset_0_0_0_3px_#000000]' : ''}`}
        >
            <div className="flex items-start justify-between gap-2">
                <span className="border-2 border-current px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.18em]">
                    {card.type === 'payload' ? 'PL' : 'MD'}
                </span>
                <span className="text-xs font-semibold">{card.energy}</span>
            </div>

            <div className="flex flex-1 items-center justify-center">
                <div className="text-4xl font-black uppercase tracking-tight">
                    {getCardInitials(card.name)}
                </div>
            </div>

            <div className="flex items-end justify-between gap-2">
                <span className="text-[9px] font-semibold uppercase tracking-[0.18em]">
                    {formatDomainName(card.domain)}
                </span>
                {isAssigned ? (
                    <span className="border-2 border-current px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.18em]">
                        Queued
                    </span>
                ) : null}
            </div>

            <div className="pointer-events-none absolute bottom-full left-1/2 z-40 mb-3 hidden w-56 -translate-x-1/2 flex-col gap-2 border-[3px] border-black bg-white p-3 text-black shadow-[6px_6px_0_0_#000000] group-hover:flex group-focus-visible:flex">
                <div className="flex items-start justify-between gap-3">
                    <div>
                        <div className="text-base font-semibold leading-tight">{card.name}</div>
                        <div className="text-[11px] font-semibold uppercase tracking-[0.16em]">
                            {formatDomainName(card.domain)} · {formatTypeName(card.type)}
                        </div>
                    </div>
                    <div className="border-2 border-black px-2 py-1 text-xs font-semibold">
                        {card.energy} EN
                    </div>
                </div>

                <div className="text-xs leading-5">{formatCardDetails(card)}</div>

                <div className="flex flex-wrap gap-1.5">
                    {card.tags.map((tag) => (
                        <span key={tag} className="border-2 border-black px-2 py-1 text-[10px] font-semibold uppercase">
                            {tag}
                        </span>
                    ))}
                </div>
            </div>
        </button>
    );
}

type NextCardPreviewProps = {
    card: CombatCard | null;
};

function NextCardPreview({ card }: NextCardPreviewProps)
{
    if (card === null) {
        return (
            <div className="flex min-h-[88px] items-center justify-center border-[3px] border-dashed border-black px-3 text-center text-sm font-semibold">
                No next card
            </div>
        );
    }

    return (
        <div className={`flex min-h-[88px] flex-col justify-between border-[3px] border-black p-3 ${getCardToneClasses(card)}`}>
            <div className="flex items-start justify-between gap-2">
                <div>
                    <div className="text-lg font-semibold leading-tight">{card.name}</div>
                    <div className="text-[11px] font-semibold uppercase tracking-[0.16em]">
                        {formatTypeName(card.type)}
                    </div>
                </div>
                <div className="border-2 border-current px-2 py-1 text-xs font-semibold">
                    {card.energy} EN
                </div>
            </div>
            <div className="text-xs leading-5">{formatCardDetails(card)}</div>
        </div>
    );
}

type PotionInventoryPanelProps = {
    potionInventory: BattlePotionInventory;
    onPotionDragStart: (event: DragEvent<HTMLButtonElement>, potionId: PotionId) => void;
};

function PotionInventoryPanel({ potionInventory, onPotionDragStart }: PotionInventoryPanelProps)
{
    const potionItems = Object.values(POTION_DEFINITIONS);
    const totalPotions = potionItems.reduce((sum, potion) => sum + potionInventory[potion.id], 0);

    return (
        <div className="group relative pointer-events-auto">
            <button
                type="button"
                className="flex h-18 min-w-[132px] items-center justify-between gap-3 border-[3px] border-black bg-[#c5ebff]/95 px-4 py-3 text-left shadow-[4px_4px_0_0_#000000]"
            >
                <div>
                    <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Potions</div>
                    <div className="text-lg font-black uppercase">{totalPotions} Left</div>
                </div>
                <div className="flex h-12 w-12 items-center justify-center border-[3px] border-black bg-white text-2xl">
                    !
                </div>
            </button>

            <div className="absolute bottom-full right-0 z-40 mb-3 hidden w-[280px] flex-col gap-3 border-[3px] border-black bg-[#fff8dd] p-3 text-black shadow-[6px_6px_0_0_#000000] group-hover:flex group-focus-within:flex">
                <div>
                    <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Inventory</div>
                    <div className="text-sm font-semibold">Drag onto yourself to use.</div>
                </div>

                <div className="flex flex-col gap-2">
                    {potionItems.map((potion) => {
                        const quantity = potionInventory[potion.id];
                        const isAvailable = quantity > 0;

                        return (
                            <button
                                key={potion.id}
                                type="button"
                                draggable={isAvailable}
                                disabled={!isAvailable}
                                onDragStart={(event) => {
                                    if (!isAvailable) {
                                        event.preventDefault();
                                        return;
                                    }

                                    onPotionDragStart(event, potion.id);
                                }}
                                className={`flex items-start gap-3 border-[3px] border-black p-3 text-left ${isAvailable ? 'bg-white' : 'bg-stone-200 opacity-60'}`}
                            >
                                <div className="flex h-12 w-12 shrink-0 items-center justify-center border-[3px] border-black bg-[#d7ebff] text-sm font-black uppercase">
                                    {potion.shortLabel}
                                </div>
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="text-sm font-black uppercase">{potion.name}</div>
                                        <div className="border-2 border-black px-2 py-0.5 text-[10px] font-semibold uppercase">x{quantity}</div>
                                    </div>
                                    <div className="mt-1 text-xs font-semibold uppercase tracking-[0.14em] text-[#154a91]">{potion.effectLabel}</div>
                                    <div className="mt-1 text-xs leading-5">{potion.description}</div>
                                </div>
                            </button>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}

type SetupScreenProps = {
    selectedDomain: string | null;
    onDomainSelect: (domain: string) => void;
    cardTypeFilter: CardTypeFilter;
    onCardTypeFilterChange: (filter: CardTypeFilter) => void;
    filteredAvailableCards: CombatCard[];
    selectedCardIds: string[];
    selectedCards: CombatCard[];
    payloadCount: number;
    modifierCount: number;
    isDeckFull: boolean;
    hasPayload: boolean;
    hasModifier: boolean;
    canStartBattle: boolean;
    onCardSelect: (cardId: string) => void;
    onSelectedCardRemove: (cardId: string) => void;
    onStartBattle: () => void;
};

function SetupScreen({
    selectedDomain,
    onDomainSelect,
    cardTypeFilter,
    onCardTypeFilterChange,
    filteredAvailableCards,
    selectedCardIds,
    selectedCards,
    payloadCount,
    modifierCount,
    isDeckFull,
    hasPayload,
    hasModifier,
    canStartBattle,
    onCardSelect,
    onSelectedCardRemove,
    onStartBattle
}: SetupScreenProps)
{
    return (
        <div className="grid min-h-0 flex-1 gap-4 xl:grid-cols-[minmax(0,1.75fr)_340px]">
            <div className="flex min-h-0 flex-col gap-4">
                <section className="border-[3px] border-black bg-white p-3 sm:p-4">
                    <div className="mb-4 flex items-center justify-between gap-3">
                        <div>
                            <div className="text-sm font-semibold uppercase tracking-[0.2em]">Domain</div>
                            <div className="text-2xl font-semibold">Choose a class</div>
                        </div>
                        <div className="border-[3px] border-black px-3 py-2 text-sm font-semibold uppercase">
                            {selectedDomain ? formatDomainName(selectedDomain) : 'Not selected'}
                        </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                        {classDomains.map((domain) => {
                            const isActive = selectedDomain === domain;

                            return (
                                <button
                                    key={domain}
                                    type="button"
                                    onClick={() => onDomainSelect(domain)}
                                    className={`border-[3px] border-black px-4 py-4 text-left ${
                                        isActive ? 'bg-black text-white' : 'bg-white'
                                    }`}
                                >
                                    <div className="text-xs font-semibold uppercase tracking-[0.2em]">Domain</div>
                                    <div className="text-2xl font-semibold">{formatDomainName(domain)}</div>
                                </button>
                            );
                        })}
                    </div>
                </section>

                <section className="flex min-h-0 flex-1 flex-col border-[3px] border-black bg-white p-3 sm:p-4">
                    <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                        <div>
                            <div className="text-sm font-semibold uppercase tracking-[0.2em]">Available Cards</div>
                            <div className="text-2xl font-semibold">Select cards for your deck</div>
                        </div>
                        <div className="text-sm font-semibold uppercase">
                            {selectedDomain ? `${filteredAvailableCards.length} shown` : 'Choose a domain to unlock cards'}
                        </div>
                    </div>

                    {selectedDomain ? (
                        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                            <div className="mb-3 flex flex-wrap gap-2">
                                {cardTypeFilters.map((filter) => {
                                    const isActive = cardTypeFilter === filter;

                                    return (
                                        <button
                                            key={filter}
                                            type="button"
                                            onClick={() => onCardTypeFilterChange(filter)}
                                            className={`border-[3px] border-black px-3 py-2 text-sm font-semibold uppercase ${
                                                isActive ? 'bg-black text-white' : 'bg-white'
                                            }`}
                                        >
                                            {formatFilterLabel(filter)}
                                        </button>
                                    );
                                })}
                            </div>

                            <div className="grid gap-3 lg:grid-cols-2">
                                {filteredAvailableCards.map((card) => {
                                    const isSelected = selectedCardIds.includes(card.id);
                                    const isDisabled = !isSelected && selectedCardIds.length >= MAX_DECK_SIZE;

                                    return (
                                        <CardButton
                                            key={card.id}
                                            card={card}
                                            isSelected={isSelected}
                                            isDisabled={isDisabled}
                                            onClick={onCardSelect}
                                        />
                                    );
                                })}
                            </div>
                        </div>
                    ) : (
                        <div className="border-[3px] border-dashed border-black px-4 py-8 text-center text-lg font-semibold">
                            Select a domain first.
                        </div>
                    )}
                </section>
            </div>

            <aside className="flex min-h-0 flex-col gap-4">
                <section className="flex min-h-0 flex-1 flex-col border-[3px] border-black bg-white p-3 sm:p-4">
                    <div className="mb-4 flex items-end justify-between gap-3">
                        <div>
                            <div className="text-sm font-semibold uppercase tracking-[0.2em]">Selected Deck</div>
                            <div className="text-2xl font-semibold">{selectedCards.length} / {MAX_DECK_SIZE} cards</div>
                        </div>
                        <div className="border-[3px] border-black px-3 py-2 text-sm font-semibold uppercase">
                            {payloadCount} payload · {modifierCount} modifier
                        </div>
                    </div>

                    <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                        <div className="flex flex-col gap-3">
                            {selectedCards.length > 0 ? (
                                selectedCards.map((card, index) => (
                                    <button
                                        key={card.id}
                                        type="button"
                                        onClick={() => onSelectedCardRemove(card.id)}
                                        className="flex items-center justify-between gap-3 border-[3px] border-black px-3 py-3 text-left"
                                    >
                                        <div>
                                            <div className="text-xs font-semibold uppercase tracking-[0.2em]">
                                                Slot {index + 1} · {formatTypeName(card.type)}
                                            </div>
                                            <div className="text-lg font-semibold">{card.name}</div>
                                        </div>
                                        <div className="text-sm font-semibold uppercase">{card.energy} EN</div>
                                    </button>
                                ))
                            ) : (
                                <div className="border-[3px] border-dashed border-black px-4 py-8 text-center text-lg font-semibold">
                                    No cards selected yet.
                                </div>
                            )}
                        </div>
                    </div>
                </section>

                <section className="border-[3px] border-black bg-white p-3 sm:p-4">
                    <div className="mb-4 text-sm font-semibold uppercase tracking-[0.2em]">Validation</div>
                    <div className="flex flex-col gap-3">
                        <div className={`border-[3px] border-black px-3 py-3 font-semibold ${isDeckFull ? 'bg-black text-white' : 'bg-white'}`}>
                            Exactly {MAX_DECK_SIZE} cards: {isDeckFull ? 'ready' : `${selectedCards.length} selected`}
                        </div>
                        <div className={`border-[3px] border-black px-3 py-3 font-semibold ${hasPayload ? 'bg-black text-white' : 'bg-white'}`}>
                            At least one payload: {hasPayload ? 'ready' : 'missing'}
                        </div>
                        <div className={`border-[3px] border-black px-3 py-3 font-semibold ${hasModifier ? 'bg-black text-white' : 'bg-white'}`}>
                            At least one modifier: {hasModifier ? 'ready' : 'missing'}
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={onStartBattle}
                        disabled={!canStartBattle}
                        className={`mt-6 h-14 w-full border-[3px] border-black text-xl font-semibold ${
                            canStartBattle ? 'bg-black text-white' : 'bg-white opacity-45'
                        }`}
                    >
                        Start Battle
                    </button>
                </section>
            </aside>
        </div>
    );
}

type BattleScreenProps = {
    battleSession: BattleSession;
    allEnemiesDefeated: boolean;
    battlePlayer: BattlePlayerState;
    payloadHandCards: CombatCard[];
    modifierHandCards: CombatCard[];
    potionInventory: BattlePotionInventory;
    nextCard: CombatCard | null;
    nextRefillInMs: number | null;
    recentBattleLog: string[];
    battleTimerLabel: string;
    elixirPhaseLabel: string;
    selectedTargetId: TrainingDummyId;
    battleTargetStacks: BattleTargetStacks;
    queuedEnergyCost: number;
    canExecuteAttack: boolean;
    onPhaserSceneReady: (scene: Phaser.Scene) => void;
    onHandCardClick: (cardId: string) => void;
    onHandCardDragStart: (event: DragEvent<HTMLButtonElement>, cardId: string) => void;
    onPotionDragStart: (event: DragEvent<HTMLButtonElement>, potionId: PotionId) => void;
    onExecuteAttack: () => void;
};

function BattleScreen({
    battleSession,
    allEnemiesDefeated,
    battlePlayer,
    payloadHandCards,
    modifierHandCards,
    potionInventory,
    nextCard,
    nextRefillInMs,
    recentBattleLog,
    battleTimerLabel,
    elixirPhaseLabel,
    selectedTargetId,
    battleTargetStacks,
    queuedEnergyCost,
    canExecuteAttack,
    onPhaserSceneReady,
    onHandCardClick,
    onHandCardDragStart,
    onPotionDragStart,
    onExecuteAttack
}: BattleScreenProps)
{
    const assignedCardIds = Object.values(battleTargetStacks).flat();
    const selectedTargetLabel = getTrainingDummyLabel(selectedTargetId);
    const stackedTargetId = getStackedTargetId(battleTargetStacks);
    const queuedCards = (stackedTargetId ? battleTargetStacks[stackedTargetId] : []).flatMap((cardId) => {
        const card = combatCardMap.get(cardId);

        return card ? [card] : [];
    });
    const attackTargetLabel = allEnemiesDefeated
        ? 'Cleared'
        : stackedTargetId
            ? getTrainingDummyLabel(stackedTargetId)
            : selectedTargetLabel;
    const handCards = [...payloadHandCards, ...modifierHandCards]
        .slice(0, MAX_VISIBLE_HAND_SIZE);

    return (
        <div className="relative h-full w-full overflow-hidden bg-[#7fd03e] text-black">
            <PhaserGame currentActiveScene={onPhaserSceneReady} />

            <div className="pointer-events-none absolute inset-0">
                <button
                    type="button"
                    className="pointer-events-auto absolute left-5 top-5 z-20 border-[4px] border-black bg-[#da2626] px-6 py-5 text-2xl font-black uppercase text-white shadow-[6px_6px_0_0_#000000]"
                >
                    Flee
                </button>

                <button
                    type="button"
                    aria-label="Battle menu"
                    className="pointer-events-auto absolute right-5 top-5 z-20 flex h-16 w-16 items-center justify-center border-[4px] border-black bg-[#f6d46f] text-3xl font-black shadow-[4px_4px_0_0_#000000]"
                >
                    +
                </button>

                {allEnemiesDefeated ? (
                    <div className="absolute left-1/2 top-[22%] z-30 -translate-x-1/2 border-[4px] border-black bg-[#fff8dd]/96 px-6 py-4 text-center shadow-[8px_8px_0_0_#000000]">
                        <div className="text-sm font-semibold uppercase tracking-[0.2em]">Battle Cleared</div>
                        <div className="text-3xl font-black uppercase">All Dummies Defeated</div>
                    </div>
                ) : null}

                <div className="absolute left-5 top-5 z-30 right-24 lg:right-[348px]">
                    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                        <div className="border-[3px] border-black bg-[#fff8dd]/92 px-3 py-2 backdrop-blur-sm">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Energy</div>
                            <div className="text-xl font-semibold">{formatEnergy(battleSession.energy)} / {MAX_BATTLE_ENERGY}</div>
                        </div>
                        <div className="border-[3px] border-black bg-[#fff8dd]/92 px-3 py-2 backdrop-blur-sm">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Battle Time</div>
                            <div className="text-xl font-semibold">{battleTimerLabel}</div>
                        </div>
                        <div className="border-[3px] border-black bg-[#fff8dd]/92 px-3 py-2 backdrop-blur-sm">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Elixir</div>
                            <div className="text-lg font-semibold">{elixirPhaseLabel}</div>
                        </div>
                        <div className="border-[3px] border-black bg-[#fff8dd]/92 px-3 py-2 backdrop-blur-sm">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Queue</div>
                            <div className="text-lg font-semibold">{queuedCards.length} / 3 cards</div>
                        </div>
                        <div className="border-[3px] border-black bg-[#d7ebff]/92 px-3 py-2 backdrop-blur-sm">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Player</div>
                            <div className="text-lg font-semibold">{battlePlayer.currentHp} / {battlePlayer.maxHp} HP</div>
                            <div className="text-xs font-semibold uppercase tracking-[0.14em] text-[#154a91]">Shield {battlePlayer.shield}</div>
                        </div>
                    </div>
                </div>

                <aside className="pointer-events-auto absolute bottom-5 right-5 z-30 flex w-[320px] max-w-[calc(100vw-40px)] flex-col gap-3">
                    <PotionInventoryPanel
                        potionInventory={potionInventory}
                        onPotionDragStart={onPotionDragStart}
                    />

                    <section className="border-[3px] border-black bg-[#efe5c4]/94 p-3 backdrop-blur-sm">
                        <div className="mb-3 flex items-center justify-between gap-3">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Target Stack</div>
                            <div className="text-xs font-semibold uppercase">{attackTargetLabel}</div>
                        </div>

                        <div className="mb-3 border-[3px] border-black bg-white px-3 py-3">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Active Stack</div>
                            <div className="mt-2 flex min-h-12 flex-wrap gap-2">
                                {(stackedTargetId ? battleTargetStacks[stackedTargetId] : []).length > 0 ? (
                                    (stackedTargetId ? battleTargetStacks[stackedTargetId] : []).map((cardId) => {
                                        const card = combatCardMap.get(cardId);

                                        if (!card) {
                                            return null;
                                        }

                                        return (
                                            <div
                                                key={card.id}
                                                className={`flex h-10 w-10 items-center justify-center border-[3px] border-black text-sm font-black uppercase ${getCardToneClasses(card)}`}
                                            >
                                                {getCardInitials(card.name)}
                                            </div>
                                        );
                                    })
                                ) : (
                                    <div className="text-sm font-semibold opacity-65">
                                        Drop or click cards onto a dummy.
                                    </div>
                                )}
                            </div>
                        </div>

                        <button
                            type="button"
                            onClick={onExecuteAttack}
                            disabled={!canExecuteAttack}
                            className={`h-12 w-full border-[3px] border-black text-lg font-semibold ${
                                canExecuteAttack ? 'bg-black text-white' : 'bg-white opacity-45'
                            }`}
                        >
                            Attack {attackTargetLabel} · {queuedEnergyCost} EN
                        </button>
                    </section>
                </aside>

                <section className="pointer-events-none absolute bottom-5 left-5 right-[337px] z-30">
                    <div className="flex max-w-full items-end gap-3">
                        <div className="pointer-events-auto w-fit max-w-full border-[3px] border-black bg-[#efe5c4]/94 p-3 backdrop-blur-sm">
                            <div className="max-w-full overflow-x-auto overflow-y-visible pb-1">
                                <div className="flex min-w-max gap-3">
                                    {handCards.map((card) => (
                                    <BattleTokenCard
                                        key={card.id}
                                        card={card}
                                        isPlayable={!allEnemiesDefeated && battleSession.energy >= card.energy}
                                        isAssigned={assignedCardIds.includes(card.id)}
                                        onClick={onHandCardClick}
                                        onDragStart={onHandCardDragStart}
                                    />
                                    ))}
                                </div>
                            </div>
                        </div>

                        <div className="pointer-events-auto hidden w-[260px] shrink-0 border-[3px] border-black bg-[#efe5c4]/94 p-3 backdrop-blur-sm xl:block">
                            <div className="mb-2 flex items-center justify-between gap-3">
                                <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Next Card</div>
                                <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">
                                    {formatCooldown(nextRefillInMs)}
                                </div>
                            </div>
                            <NextCardPreview card={nextCard} />
                            <div className="mt-3 flex flex-col gap-2">
                                {recentBattleLog.map((entry, index) => (
                                    <div key={`${entry}-${index}`} className="border-[3px] border-black bg-white px-3 py-2 text-sm font-semibold">
                                        {entry}
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                </section>
            </div>
        </div>
    );
}

function App()
{
    const [selectedDomain, setSelectedDomain] = useState<string | null>(null);
    const [selectedCardIds, setSelectedCardIds] = useState<string[]>([]);
    const [cardTypeFilter, setCardTypeFilter] = useState<CardTypeFilter>('all');
    const [battleSession, setBattleSession] = useState<BattleSession | null>(null);
    const [battlePlayer, setBattlePlayer] = useState<BattlePlayerState>(createInitialBattlePlayer);
    const [battleEnemies, setBattleEnemies] = useState<BattleEnemies>(createInitialBattleEnemies);
    const [potionInventory, setPotionInventory] = useState<BattlePotionInventory>(createInitialPotionInventory);
    const [activePhaserScene, setActivePhaserScene] = useState<Phaser.Scene | null>(null);
    const [selectedTargetId, setSelectedTargetId] = useState<TrainingDummyId>(DEFAULT_TRAINING_DUMMY_ID);
    const [battleTargetStacks, setBattleTargetStacks] = useState<BattleTargetStacks>(createEmptyTargetStacks);
    const [pendingAttack, setPendingAttack] = useState<PendingBattleAttack | null>(null);
    const pendingAttackRef = useRef<PendingBattleAttack | null>(null);

    const availableCards = selectedDomain === null
        ? []
        : combatCards.filter((card) => card.domain === 'all' || card.domain === selectedDomain);
    const filteredAvailableCards = cardTypeFilter === 'all'
        ? availableCards
        : availableCards.filter((card) => card.type === cardTypeFilter);
    const selectedCards = selectedCardIds.flatMap((cardId) => {
        const card = combatCardMap.get(cardId);

        return card ? [card] : [];
    });
    const payloadCount = selectedCards.filter((card) => card.type === 'payload').length;
    const modifierCount = selectedCards.filter((card) => card.type === 'modifier').length;
    const isDeckFull = selectedCards.length === MAX_DECK_SIZE;
    const hasPayload = payloadCount > 0;
    const hasModifier = modifierCount > 0;
    const canStartBattle = selectedDomain !== null && isDeckFull && hasPayload && hasModifier;
    const payloadHandCards = battleSession?.payloadHandCardIds.flatMap((cardId) => {
        const card = combatCardMap.get(cardId);

        return card ? [card] : [];
    }) ?? [];
    const modifierHandCards = battleSession?.modifierHandCardIds.flatMap((cardId) => {
        const card = combatCardMap.get(cardId);

        return card ? [card] : [];
    }) ?? [];
    const nextCard = battleSession?.nextCardId ? combatCardMap.get(battleSession.nextCardId) ?? null : null;
    const now = Date.now();
    const nextRefillInMs = battleSession?.nextRefillAt === null || battleSession === null
        ? null
        : Math.max(0, battleSession.nextRefillAt - now);
    const currentElixirPhase = battleSession === null ? null : getCurrentElixirPhase(battleSession, now);
    const battleTimerLabel = battleSession === null ? '00:00' : formatBattleTime(now - battleSession.battleStartedAt);
    const isBattleActive = battleSession !== null;
    const stackedTargetId = getStackedTargetId(battleTargetStacks);
    const queuedCardIds = stackedTargetId ? battleTargetStacks[stackedTargetId] : [];
    const queuedCards = queuedCardIds.flatMap((cardId) => {
        const card = combatCardMap.get(cardId);

        return card ? [card] : [];
    });
    const queuedEnergyCost = queuedCards.reduce((sum, card) => sum + card.energy, 0);
    const hasQueuedPayload = queuedCards.some((card) => card.type === 'payload');
    const attackTargetLabel = stackedTargetId ? getTrainingDummyLabel(stackedTargetId) : getTrainingDummyLabel(selectedTargetId);
    const allEnemiesDefeated = TRAINING_DUMMY_IDS.every((targetId) => battleEnemies[targetId].isDead);
    const battlefieldSnapshot = useMemo(() => buildBattlefieldSnapshot(
        battlePlayer,
        battleEnemies,
        battleTargetStacks,
        selectedTargetId,
        allEnemiesDefeated
    ), [allEnemiesDefeated, battleEnemies, battlePlayer, battleTargetStacks, selectedTargetId]);
    const canExecuteAttack = battleSession !== null
        && !allEnemiesDefeated
        && hasQueuedPayload
        && queuedEnergyCost <= battleSession.energy
        && pendingAttack === null;

    useEffect(() => {
        if (!isBattleActive) {
            return;
        }

        const intervalId = window.setInterval(() => {
            setBattleSession((currentSession) => {
                if (currentSession === null) {
                    return currentSession;
                }

                return ensurePayloadVisible(advanceBattleSession(currentSession, Date.now(), combatCardMap), combatCardMap);
            });
        }, BATTLE_TICK_MS);

        return () => {
            window.clearInterval(intervalId);
        };
    }, [isBattleActive]);

    useEffect(() => {
        if (battleSession === null) {
            return;
        }

        const visibleHandCardIds = getVisibleHandCardIds(battleSession);

        setBattleTargetStacks((currentStacks) => {
            let hasChanged = false;
            const nextStacks = createEmptyTargetStacks();

            for (const targetId of TRAINING_DUMMY_IDS) {
                const nextCardIds = currentStacks[targetId].filter((cardId) => {
                    return visibleHandCardIds.includes(cardId) && !battleEnemies[targetId].isDead;
                });

                nextStacks[targetId] = nextCardIds;
                hasChanged = hasChanged || nextCardIds.length !== currentStacks[targetId].length;
            }

            return hasChanged ? nextStacks : currentStacks;
        });
    }, [battleEnemies, battleSession]);

    useEffect(() => {
        if (battleSession === null || allEnemiesDefeated || !battleEnemies[selectedTargetId].isDead) {
            return;
        }

        const firstAliveTargetId = getFirstAliveTargetId(battleEnemies);

        if (firstAliveTargetId !== null) {
            setSelectedTargetId(firstAliveTargetId);
        }
    }, [allEnemiesDefeated, battleEnemies, battleSession, selectedTargetId]);

    useEffect(() => {
        if (!isBattleActive || activePhaserScene === null) {
            return;
        }

        EventBus.emit('battlefield-state-updated', battlefieldSnapshot);
    }, [activePhaserScene, battlefieldSnapshot, isBattleActive]);

    const handleDomainSelect = (domain: string) => {
        setSelectedDomain(domain);
        setSelectedCardIds([]);
        setCardTypeFilter('all');
    };

    const handleCardSelect = (cardId: string) => {
        if (selectedDomain === null) {
            return;
        }

        setSelectedCardIds((currentCardIds) => {
            if (currentCardIds.includes(cardId)) {
                return currentCardIds.filter((currentCardId) => currentCardId !== cardId);
            }

            if (currentCardIds.length >= MAX_DECK_SIZE) {
                return currentCardIds;
            }

            return [...currentCardIds, cardId];
        });
    };

    const handleSelectedCardRemove = (cardId: string) => {
        setSelectedCardIds((currentCardIds) => currentCardIds.filter((currentCardId) => currentCardId !== cardId));
    };

    const handleStartBattle = () => {
        if (!canStartBattle) {
            return;
        }

        pendingAttackRef.current = null;
        setPendingAttack(null);
        setBattlePlayer(createInitialBattlePlayer());
        setBattleEnemies(createInitialBattleEnemies());
        setPotionInventory(createInitialPotionInventory());
        setSelectedTargetId(DEFAULT_TRAINING_DUMMY_ID);
        setBattleTargetStacks(createEmptyTargetStacks());
        setBattleSession(createBattleSession(selectedCardIds, Date.now(), combatCardMap));
    };

    const handleHandCardDragStart = (event: DragEvent<HTMLButtonElement>, cardId: string) => {
        if (pendingAttackRef.current !== null) {
            event.preventDefault();
            return;
        }

        event.dataTransfer.setData('text/plain', cardId);
        event.dataTransfer.setData('application/json', JSON.stringify({ dragType: 'card', cardId }));
        event.dataTransfer.effectAllowed = 'move';
    };

    const handlePotionDragStart = (event: DragEvent<HTMLButtonElement>, potionId: PotionId) => {
        if (pendingAttackRef.current !== null || battleSession === null) {
            event.preventDefault();
            return;
        }

        event.dataTransfer.setData('application/json', JSON.stringify({ dragType: 'potion', potionId }));
        event.dataTransfer.setData('text/plain', potionId);
        event.dataTransfer.effectAllowed = 'move';
    };

    const assignCardToTargetStack = (cardId: string, targetId: TrainingDummyId) => {
        if (pendingAttackRef.current !== null || battleSession === null || battleEnemies[targetId].isDead || allEnemiesDefeated) {
            return;
        }

        const card = combatCardMap.get(cardId);

        if (!card || !getVisibleHandCardIds(battleSession).includes(cardId)) {
            return;
        }

        setSelectedTargetId(targetId);
        setBattleTargetStacks((currentStacks) => {
            const currentTargetId = getCardTargetId(currentStacks, cardId);
            const stackedTargetId = getStackedTargetId(currentStacks);
            const shouldClearOtherTarget = stackedTargetId !== null && stackedTargetId !== targetId;
            const baseStacks = shouldClearOtherTarget ? createEmptyTargetStacks() : {
                'dummy-1': [...currentStacks['dummy-1']],
                'dummy-2': [...currentStacks['dummy-2']],
                'dummy-3': [...currentStacks['dummy-3']]
            };
            const targetCardIds = baseStacks[targetId].filter((currentCardId) => currentCardId !== cardId);

            if (currentTargetId !== null && currentTargetId === targetId && currentStacks[targetId].includes(cardId)) {
                return currentStacks;
            }

            if (!canAddCardToTargetStack(targetCardIds, card)) {
                return currentStacks;
            }

            baseStacks[targetId] = orderTargetStack([...targetCardIds, cardId]);

            return baseStacks;
        });
    };

    const handleHandCardClick = (cardId: string) => {
        if (pendingAttackRef.current !== null || allEnemiesDefeated || battleEnemies[selectedTargetId].isDead) {
            return;
        }

        const assignedTargetId = getCardTargetId(battleTargetStacks, cardId);

        if (assignedTargetId !== null && assignedTargetId === selectedTargetId) {
            setBattleTargetStacks((currentStacks) => ({
                ...currentStacks,
                [assignedTargetId]: currentStacks[assignedTargetId].filter((currentCardId) => currentCardId !== cardId)
            }));
            return;
        }

        assignCardToTargetStack(cardId, selectedTargetId);
    };

    const handleExecuteAttack = () => {
        if (pendingAttackRef.current !== null || battleSession === null || stackedTargetId === null) {
            return;
        }

        const targetEnemy = battleEnemies[stackedTargetId];

        if (!targetEnemy || targetEnemy.isDead) {
            return;
        }

        const resolvedDamage = resolveStackDamage(queuedCardIds, combatCardMap);
        const appliedDamage = applyDamageToEnemy(targetEnemy, resolvedDamage);
        const combatLogEntries = buildCombatLogEntries(targetEnemy.label, resolvedDamage, appliedDamage);
        const attackNow = Date.now();
        const nextPendingAttack: PendingBattleAttack = {
            attackId: `${attackNow}-${Math.random().toString(36).slice(2, 8)}`,
            attackNow,
            targetId: stackedTargetId,
            targetLabel: attackTargetLabel,
            queuedCardIds: [...queuedCardIds],
            resolvedDamage,
            appliedDamage,
            combatLogEntries,
            impactApplied: false
        };

        pendingAttackRef.current = nextPendingAttack;
        setPendingAttack(nextPendingAttack);

        const animationRequest: BattleAttackAnimationRequest = {
            attackId: nextPendingAttack.attackId,
            attackerId: 'player',
            targetId: stackedTargetId,
            cardIds: [...queuedCardIds],
            payloadCardId: resolvedDamage.payloadCard?.id ?? null,
            modifierCardIds: resolvedDamage.modifierCards.map((card) => card.id),
            hitCount: resolvedDamage.hitCount,
            totalDamage: appliedDamage.actualDamage,
            defeated: appliedDamage.defeated,
            timings: {
                lungeMs: 170,
                impactMs: 80,
                returnMs: 190
            },
            effects: {
                slash: true,
                hitFlash: true,
                cameraShake: appliedDamage.actualDamage > 0
            }
        };

        EventBus.emit('battle-attack-animation-request', animationRequest);
    };

    const handleTargetSelect = (targetId: TrainingDummyId) => {
        if (pendingAttackRef.current !== null || battleEnemies[targetId].isDead) {
            return;
        }

        setSelectedTargetId(targetId);
    };

    useEffect(() => {
        if (!isBattleActive) {
            return;
        }

        const handleBattleTargetSelected = (targetId: string) => {
            if (TRAINING_DUMMY_IDS.includes(targetId as TrainingDummyId)) {
                handleTargetSelect(targetId as TrainingDummyId);
            }
        };
        const handleBattleCardDropped = (payload: { cardId?: string; targetId?: string }) => {
            if (!payload.cardId || !payload.targetId || !TRAINING_DUMMY_IDS.includes(payload.targetId as TrainingDummyId)) {
                return;
            }

            assignCardToTargetStack(payload.cardId, payload.targetId as TrainingDummyId);
        };
        const handleBattlePotionDropped = (payload: { potionId?: string; targetId?: string }) => {
            if (!payload.potionId || payload.targetId !== 'player-1') {
                return;
            }

            const potionId = payload.potionId as PotionId;

            if (!(potionId in POTION_DEFINITIONS) || pendingAttackRef.current !== null) {
                return;
            }

            if (potionInventory[potionId] <= 0) {
                return;
            }

            const appliedPotion = applyPotionToPlayer(battlePlayer, potionId);

            if (!appliedPotion.consumed) {
                return;
            }

            setBattlePlayer(appliedPotion.player);
            setPotionInventory((currentInventory) => ({
                ...currentInventory,
                [potionId]: Math.max(0, currentInventory[potionId] - 1)
            }));
            setBattleSession((currentSession) => {
                if (currentSession === null) {
                    return currentSession;
                }

                return {
                    ...currentSession,
                    battleLog: [appliedPotion.logEntry, ...currentSession.battleLog].slice(0, 5)
                };
            });
        };

        EventBus.on('battle-target-selected', handleBattleTargetSelected);
        EventBus.on('battle-card-dropped-on-target', handleBattleCardDropped);
        EventBus.on('battle-potion-dropped-on-target', handleBattlePotionDropped);

        return () => {
            EventBus.off('battle-target-selected', handleBattleTargetSelected);
            EventBus.off('battle-card-dropped-on-target', handleBattleCardDropped);
            EventBus.off('battle-potion-dropped-on-target', handleBattlePotionDropped);
        };
    }, [allEnemiesDefeated, battleEnemies, battlePlayer, isBattleActive, potionInventory, selectedTargetId, battleSession]);

    useEffect(() => {
        if (!isBattleActive) {
            return;
        }

        const applyPendingAttackImpact = (attack: PendingBattleAttack) => {
            setBattleEnemies((currentEnemies) => ({
                ...currentEnemies,
                [attack.targetId]: attack.appliedDamage.enemy
            }));

            setBattleSession((currentSession) => {
                if (currentSession === null) {
                    return currentSession;
                }

                const playedSession = playBattleCards(currentSession, attack.queuedCardIds, attack.targetLabel, attack.attackNow, combatCardMap);
                const nextBattleLog = [...attack.combatLogEntries, ...playedSession.battleLog.filter((_, index) => index !== 0)];

                return {
                    ...playedSession,
                    battleLog: nextBattleLog.slice(0, 5)
                };
            });

            setBattleTargetStacks(createEmptyTargetStacks());
        };

        const handleAttackImpact = (payload: { attackId?: string }) => {
            const activePendingAttack = pendingAttackRef.current;

            if (!payload.attackId || activePendingAttack === null || payload.attackId !== activePendingAttack.attackId || activePendingAttack.impactApplied) {
                return;
            }

            const nextPendingAttack = {
                ...activePendingAttack,
                impactApplied: true
            };

            pendingAttackRef.current = nextPendingAttack;
            setPendingAttack(nextPendingAttack);
            applyPendingAttackImpact(nextPendingAttack);
        };

        const handleAttackComplete = (payload: { attackId?: string }) => {
            const activePendingAttack = pendingAttackRef.current;

            if (!payload.attackId || activePendingAttack === null || payload.attackId !== activePendingAttack.attackId) {
                return;
            }

            if (!activePendingAttack.impactApplied) {
                applyPendingAttackImpact({
                    ...activePendingAttack,
                    impactApplied: true
                });
            }

            pendingAttackRef.current = null;
            setPendingAttack(null);
        };

        EventBus.on('battle-attack-animation-impact', handleAttackImpact);
        EventBus.on('battle-attack-animation-complete', handleAttackComplete);

        return () => {
            EventBus.off('battle-attack-animation-impact', handleAttackImpact);
            EventBus.off('battle-attack-animation-complete', handleAttackComplete);
        };
    }, [isBattleActive]);

    return (
        <div id="app" className="h-screen w-screen overflow-hidden bg-[#7fd03e] text-black">
            {battleSession === null ? (
                <div className="flex h-full w-full flex-col bg-stone-100 p-3 sm:p-4">
                    <SetupScreen
                        selectedDomain={selectedDomain}
                        onDomainSelect={handleDomainSelect}
                        cardTypeFilter={cardTypeFilter}
                        onCardTypeFilterChange={setCardTypeFilter}
                        filteredAvailableCards={filteredAvailableCards}
                        selectedCardIds={selectedCardIds}
                        selectedCards={selectedCards}
                        payloadCount={payloadCount}
                        modifierCount={modifierCount}
                        isDeckFull={isDeckFull}
                        hasPayload={hasPayload}
                        hasModifier={hasModifier}
                        canStartBattle={canStartBattle}
                        onCardSelect={handleCardSelect}
                        onSelectedCardRemove={handleSelectedCardRemove}
                        onStartBattle={handleStartBattle}
                    />
                </div>
            ) : (
                <BattleScreen
                    battleSession={battleSession}
                    allEnemiesDefeated={allEnemiesDefeated}
                    battlePlayer={battlePlayer}
                    payloadHandCards={payloadHandCards}
                    modifierHandCards={modifierHandCards}
                    potionInventory={potionInventory}
                    nextCard={nextCard}
                    nextRefillInMs={nextRefillInMs}
                    recentBattleLog={battleSession.battleLog.slice(0, 2)}
                    battleTimerLabel={battleTimerLabel}
                    elixirPhaseLabel={currentElixirPhase?.label ?? 'Single Elixir'}
                    selectedTargetId={selectedTargetId}
                    battleTargetStacks={battleTargetStacks}
                    queuedEnergyCost={queuedEnergyCost}
                    canExecuteAttack={canExecuteAttack}
                    onPhaserSceneReady={setActivePhaserScene}
                    onHandCardClick={handleHandCardClick}
                    onHandCardDragStart={handleHandCardDragStart}
                    onPotionDragStart={handlePotionDragStart}
                    onExecuteAttack={handleExecuteAttack}
                />
            )}
        </div>
    );
}

export default App;
