import type { CSSProperties, DragEvent } from 'react';
import { useEffect, useState } from 'react';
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
import type { BattlefieldSnapshot } from './game/battlefield';
import { PhaserGame } from './PhaserGame';

const MAX_DECK_SIZE = 8;
const BATTLE_TICK_MS = 100;
const cardTypeFilters = ['all', 'payload', 'modifier'] as const;
const TRAINING_DUMMY_IDS = ['dummy-1', 'dummy-2', 'dummy-3'] as const;
const MAX_TARGET_PAYLOADS = 1;
const MAX_TARGET_MODIFIERS = 2;
const TRAINING_DUMMY_MAX_HP = 100;

type CardTypeFilter = (typeof cardTypeFilters)[number];
type TrainingDummyId = (typeof TRAINING_DUMMY_IDS)[number];
type BattleTargetStacks = Record<TrainingDummyId, string[]>;
type BattleEnemies = Record<TrainingDummyId, BattleEnemyState>;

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
    battleEnemies: BattleEnemies,
    battleTargetStacks: BattleTargetStacks,
    selectedTargetId: TrainingDummyId,
    allEnemiesDefeated: boolean
): BattlefieldSnapshot => {
    return {
        allEnemiesDefeated,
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

type BattlefieldTreeProps = {
    style: CSSProperties;
    scale?: number;
};

function BattlefieldTree({ style, scale = 1 }: BattlefieldTreeProps)
{
    return (
        <div className="absolute" style={style}>
            <div
                className="relative"
                style={{
                    width: 88 * scale,
                    height: 110 * scale
                }}
            >
                <div
                    className="absolute bottom-0 left-1/2 -translate-x-1/2 border-[4px] border-black bg-[#8d5330]"
                    style={{
                        width: 20 * scale,
                        height: 34 * scale
                    }}
                />
                <div
                    className="absolute left-1/2 top-1 -translate-x-1/2 rounded-full border-[4px] border-black bg-[#2c8b42]"
                    style={{
                        width: 74 * scale,
                        height: 54 * scale
                    }}
                />
                <div
                    className="absolute left-1/2 top-6 -translate-x-[68%] rounded-full border-[4px] border-black bg-[#37a14d]"
                    style={{
                        width: 48 * scale,
                        height: 42 * scale
                    }}
                />
                <div
                    className="absolute right-1 top-6 translate-x-[10%] rounded-full border-[4px] border-black bg-[#37a14d]"
                    style={{
                        width: 48 * scale,
                        height: 42 * scale
                    }}
                />
            </div>
        </div>
    );
}

type BattlefieldRockProps = {
    style: CSSProperties;
    scale?: number;
};

function BattlefieldRock({ style, scale = 1 }: BattlefieldRockProps)
{
    return (
        <div
            className="absolute rounded-[18px] border-[4px] border-black bg-[#b9c0ca]"
            style={{
                ...style,
                width: 40 * scale,
                height: 28 * scale
            }}
        />
    );
}

type BattlefieldFlowerProps = {
    style: CSSProperties;
};

function BattlefieldFlower({ style }: BattlefieldFlowerProps)
{
    return (
        <div className="absolute" style={style}>
            <div className="relative h-8 w-8">
                <div className="absolute left-1/2 top-0 h-3 w-3 -translate-x-1/2 border-2 border-black bg-white" />
                <div className="absolute bottom-0 left-1/2 h-3 w-3 -translate-x-1/2 border-2 border-black bg-white" />
                <div className="absolute left-0 top-1/2 h-3 w-3 -translate-y-1/2 border-2 border-black bg-white" />
                <div className="absolute right-0 top-1/2 h-3 w-3 -translate-y-1/2 border-2 border-black bg-white" />
                <div className="absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 border-2 border-black bg-[#f5d548]" />
            </div>
        </div>
    );
}

type EnemyStackPreviewProps = {
    cards: CombatCard[];
};

function EnemyStackPreview({ cards }: EnemyStackPreviewProps)
{
    if (cards.length === 0) {
        return null;
    }

    return (
        <div className="absolute left-1/2 top-[58px] z-30 flex -translate-x-1/2 items-end gap-1">
            {cards.map((card, index) => (
                <div
                    key={card.id}
                    className={`flex h-11 w-11 items-center justify-center border-[3px] border-black text-sm font-black uppercase shadow-[3px_3px_0_0_#000000] ${getCardToneClasses(card, false)}`}
                    style={{
                        marginLeft: index === 0 ? 0 : -8,
                        transform: `translateY(${index * -8}px)`
                    }}
                >
                    {getCardInitials(card.name)}
                </div>
            ))}
        </div>
    );
}

type BattlefieldUnitProps = {
    label: string;
    healthLabel: string;
    role: 'player' | 'dummy';
    style: CSSProperties;
    stackedCards?: CombatCard[];
    healthRatio?: number;
    isSelected?: boolean;
    isDead?: boolean;
    onSelect?: () => void;
    onDragOverCard?: (event: DragEvent<HTMLButtonElement>) => void;
    onDropCard?: (event: DragEvent<HTMLButtonElement>) => void;
};

function BattlefieldUnit({
    label,
    healthLabel,
    role,
    style,
    stackedCards = [],
    healthRatio = 1,
    isSelected = false,
    isDead = false,
    onSelect,
    onDragOverCard,
    onDropCard
}: BattlefieldUnitProps)
{
    const unitContent = (
        <div className="relative flex flex-col items-center">
            <EnemyStackPreview cards={stackedCards} />

            <div className="mb-3 w-[124px]">
                <div className="mb-1 border-[3px] border-black bg-white/90 px-2 py-1 text-center text-sm font-semibold">
                    {healthLabel}
                </div>
                <div className="h-5 border-[3px] border-black bg-[#4f0808] p-[2px]">
                    <div
                        className={`h-full ${isDead ? 'bg-[#767676]' : 'bg-[#de2a2a]'}`}
                        style={{ width: `${Math.max(0, Math.min(1, healthRatio)) * 100}%` }}
                    />
                </div>
            </div>

            <div className="relative flex h-[132px] w-[108px] items-end justify-center">
                {isSelected && !isDead ? (
                    <>
                        <div className="absolute left-2 top-3 h-5 w-5 border-l-[4px] border-t-[4px] border-black" />
                        <div className="absolute right-2 top-3 h-5 w-5 border-r-[4px] border-t-[4px] border-black" />
                        <div className="absolute bottom-4 left-2 h-5 w-5 border-b-[4px] border-l-[4px] border-black" />
                        <div className="absolute bottom-4 right-2 h-5 w-5 border-b-[4px] border-r-[4px] border-black" />
                    </>
                ) : null}

                {isDead ? (
                    <>
                        <div className="absolute left-6 top-6 h-1.5 w-16 rotate-45 bg-black" />
                        <div className="absolute left-6 top-6 h-1.5 w-16 -rotate-45 bg-black" />
                    </>
                ) : null}

                {role === 'player' ? (
                    <div className="relative h-[110px] w-[82px]">
                        <div className="absolute left-0 top-[26px] h-[14px] w-[38px] -rotate-[38deg] border-[3px] border-black bg-[#a75a37]" />
                        <div className="absolute left-[10px] top-[16px] h-[6px] w-[28px] -rotate-[38deg] bg-[#d9dee5]" />
                        <div className="absolute left-[24px] top-[10px] h-[34px] w-[34px] border-[3px] border-black bg-[#f6d3a5]" />
                        <div className="absolute left-[18px] top-[42px] h-[40px] w-[46px] border-[3px] border-black bg-[#51639a]" />
                        <div className="absolute left-[8px] top-[49px] h-[18px] w-[14px] border-[3px] border-black bg-[#f6d3a5]" />
                        <div className="absolute right-[8px] top-[49px] h-[18px] w-[14px] border-[3px] border-black bg-[#f6d3a5]" />
                        <div className="absolute left-[23px] bottom-0 h-[32px] w-[14px] border-[3px] border-black bg-[#694228]" />
                        <div className="absolute right-[23px] bottom-0 h-[32px] w-[14px] border-[3px] border-black bg-[#694228]" />
                    </div>
                ) : (
                    <div className="relative h-[108px] w-[78px]">
                        <div className="absolute left-[26px] top-[4px] h-[24px] w-[24px] rounded-full border-[3px] border-black bg-[#b87645]" />
                        <div className="absolute left-[31px] top-[23px] h-[52px] w-[14px] border-[3px] border-black bg-[#915a2f]" />
                        <div className="absolute left-[8px] top-[39px] h-[16px] w-[60px] border-[3px] border-black bg-[#915a2f]" />
                        <div className="absolute left-[11px] bottom-[10px] h-[14px] w-[56px] border-[3px] border-black bg-[#cf9658]" />
                        <div className="absolute left-[24px] bottom-0 h-[12px] w-[8px] border-[3px] border-black bg-[#6f4525]" />
                        <div className="absolute right-[24px] bottom-0 h-[12px] w-[8px] border-[3px] border-black bg-[#6f4525]" />
                    </div>
                )}
            </div>

            <div className="mt-2 border-[3px] border-black bg-white/90 px-2 py-1 text-xs font-semibold uppercase tracking-[0.18em]">
                {label}
            </div>
        </div>
    );

    if (onSelect) {
        return (
            <button
                type="button"
                disabled={isDead}
                onClick={onSelect}
                onDragOver={onDragOverCard}
                onDrop={onDropCard}
                className={`absolute -translate-x-1/2 -translate-y-1/2 ${isDead ? 'cursor-not-allowed opacity-55 saturate-0' : isSelected ? 'scale-[1.03]' : 'hover:scale-[1.02]'}`}
                style={style}
            >
                {unitContent}
            </button>
        );
    }

    return (
        <div className="absolute -translate-x-1/2 -translate-y-1/2" style={style}>
            {unitContent}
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
    battleEnemies: BattleEnemies;
    allEnemiesDefeated: boolean;
    payloadHandCard: CombatCard | null;
    supportHandCards: CombatCard[];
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
    onTargetSelect: (targetId: TrainingDummyId) => void;
    onHandCardClick: (cardId: string) => void;
    onHandCardDragStart: (event: DragEvent<HTMLButtonElement>, cardId: string) => void;
    onExecuteAttack: () => void;
};

function BattleScreen({
    battleSession,
    battleEnemies,
    allEnemiesDefeated,
    payloadHandCard,
    supportHandCards,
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
    onTargetSelect,
    onHandCardClick,
    onHandCardDragStart,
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
    const handCards = [payloadHandCard, ...supportHandCards]
        .filter((card): card is CombatCard => card !== null)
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
                    </div>
                </div>

                <aside className="pointer-events-auto absolute bottom-5 right-5 z-30 flex w-[320px] max-w-[calc(100vw-40px)] flex-col gap-3">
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
    const [battleEnemies, setBattleEnemies] = useState<BattleEnemies>(createInitialBattleEnemies);
    const [activePhaserScene, setActivePhaserScene] = useState<Phaser.Scene | null>(null);
    const [selectedTargetId, setSelectedTargetId] = useState<TrainingDummyId>(DEFAULT_TRAINING_DUMMY_ID);
    const [battleTargetStacks, setBattleTargetStacks] = useState<BattleTargetStacks>(createEmptyTargetStacks);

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
    const payloadHandCard = battleSession?.payloadHandCardId
        ? combatCardMap.get(battleSession.payloadHandCardId) ?? null
        : null;
    const supportHandCards = battleSession?.supportHandCardIds.flatMap((cardId) => {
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
    const battlefieldSnapshot = buildBattlefieldSnapshot(
        battleEnemies,
        battleTargetStacks,
        selectedTargetId,
        allEnemiesDefeated
    );
    const canExecuteAttack = battleSession !== null
        && !allEnemiesDefeated
        && hasQueuedPayload
        && queuedEnergyCost <= battleSession.energy;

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

        setBattleEnemies(createInitialBattleEnemies());
        setSelectedTargetId(DEFAULT_TRAINING_DUMMY_ID);
        setBattleTargetStacks(createEmptyTargetStacks());
        setBattleSession(createBattleSession(selectedCardIds, Date.now(), combatCardMap));
    };

    const handleHandCardDragStart = (event: DragEvent<HTMLButtonElement>, cardId: string) => {
        event.dataTransfer.setData('text/plain', cardId);
        event.dataTransfer.effectAllowed = 'move';
    };

    const handleDummyDragOver = (event: DragEvent<HTMLButtonElement>) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
    };

    const assignCardToTargetStack = (cardId: string, targetId: TrainingDummyId) => {
        if (battleSession === null || battleEnemies[targetId].isDead || allEnemiesDefeated) {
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

    const handleDummyDrop = (event: DragEvent<HTMLButtonElement>, targetId: TrainingDummyId) => {
        event.preventDefault();
        assignCardToTargetStack(event.dataTransfer.getData('text/plain'), targetId);
    };

    const handleHandCardClick = (cardId: string) => {
        if (allEnemiesDefeated || battleEnemies[selectedTargetId].isDead) {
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
        if (battleSession === null || stackedTargetId === null) {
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

        setBattleEnemies((currentEnemies) => ({
            ...currentEnemies,
            [stackedTargetId]: appliedDamage.enemy
        }));

        setBattleSession((currentSession) => {
            if (currentSession === null) {
                return currentSession;
            }

            const playedSession = playBattleCards(currentSession, queuedCardIds, attackTargetLabel, attackNow, combatCardMap);
            const nextBattleLog = [...combatLogEntries, ...playedSession.battleLog.filter((entry, index) => index !== 0)];

            return {
                ...playedSession,
                battleLog: nextBattleLog.slice(0, 5)
            };
        });

        setBattleTargetStacks(createEmptyTargetStacks());
    };

    const handleTargetSelect = (targetId: TrainingDummyId) => {
        if (battleEnemies[targetId].isDead) {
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

        EventBus.on('battle-target-selected', handleBattleTargetSelected);
        EventBus.on('battle-card-dropped-on-target', handleBattleCardDropped);

        return () => {
            EventBus.off('battle-target-selected', handleBattleTargetSelected);
            EventBus.off('battle-card-dropped-on-target', handleBattleCardDropped);
        };
    }, [allEnemiesDefeated, battleEnemies, isBattleActive, selectedTargetId, battleSession]);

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
                    battleEnemies={battleEnemies}
                    allEnemiesDefeated={allEnemiesDefeated}
                    payloadHandCard={payloadHandCard}
                    supportHandCards={supportHandCards}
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
                    onTargetSelect={handleTargetSelect}
                    onHandCardClick={handleHandCardClick}
                    onHandCardDragStart={handleHandCardDragStart}
                    onExecuteAttack={handleExecuteAttack}
                />
            )}
        </div>
    );
}

export default App;
