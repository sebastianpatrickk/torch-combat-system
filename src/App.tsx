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
import { classDomains, combatCardMap, combatCards, type CombatCard } from './cards';

const MAX_DECK_SIZE = 8;
const BATTLE_TICK_MS = 100;
const cardTypeFilters = ['all', 'payload', 'modifier'] as const;
const BATTLE_SLOT_IDS = ['payload', 'modifier-1', 'modifier-2'] as const;
const TRAINING_DUMMY_IDS = ['dummy-1', 'dummy-2', 'dummy-3'] as const;

type CardTypeFilter = (typeof cardTypeFilters)[number];
type BattleSlotId = (typeof BATTLE_SLOT_IDS)[number];
type BattleSlots = Record<BattleSlotId, string | null>;
type TrainingDummyId = (typeof TRAINING_DUMMY_IDS)[number];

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

type BattleHandCardProps = {
    card: CombatCard;
    isPlayable: boolean;
    isAssigned: boolean;
    onClick: (cardId: string) => void;
    onDragStart: (event: DragEvent<HTMLButtonElement>, cardId: string) => void;
};

function BattleHandCard({ card, isPlayable, isAssigned, onClick, onDragStart }: BattleHandCardProps)
{
    return (
        <button
            type="button"
            draggable={isPlayable && !isAssigned}
            onClick={() => onClick(card.id)}
            onDragStart={(event) => onDragStart(event, card.id)}
            disabled={!isPlayable}
            className={`flex h-full min-h-[180px] flex-col gap-2 border-[3px] border-black p-3 text-left ${
                isAssigned ? 'bg-stone-200 shadow-[inset_0_0_0_2px_#000000]' : 'bg-white'
            } ${
                isPlayable && !isAssigned ? 'cursor-grab' : 'cursor-not-allowed opacity-60'
            }`}
        >
            <div className="flex items-start justify-between gap-2">
                <div>
                    <div className="text-lg font-semibold leading-tight">{card.name}</div>
                    <div className="text-[11px] font-semibold uppercase tracking-[0.16em]">
                        {formatDomainName(card.domain)} · {formatTypeName(card.type)}
                    </div>
                </div>
                <div className="border-2 border-current px-2 py-1 text-xs font-semibold">
                    {card.energy} EN
                </div>
            </div>

            <div className="text-xs leading-5">{formatCardDetails(card)}</div>

            <div className="mt-auto flex flex-wrap gap-1.5">
                {card.tags.map((tag) => (
                    <span key={tag} className="border-2 border-current px-2 py-1 text-[10px] font-semibold uppercase">
                        {tag}
                    </span>
                ))}
            </div>

            {isAssigned ? (
                <div className="border-2 border-current px-2 py-1 text-[10px] font-semibold uppercase text-center">
                    Queued
                </div>
            ) : null}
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
            <div className="flex min-h-[136px] items-center justify-center border-[3px] border-dashed border-black px-4 text-center text-base font-semibold">
                No next card available
            </div>
        );
    }

    return (
        <div className="flex min-h-[136px] flex-col gap-2 border-[3px] border-black bg-white p-3 text-left">
            <div className="flex items-start justify-between gap-2">
                <div>
                    <div className="text-lg font-semibold leading-tight">{card.name}</div>
                    <div className="text-[11px] font-semibold uppercase tracking-[0.16em]">
                        {formatDomainName(card.domain)} · {formatTypeName(card.type)}
                    </div>
                </div>
                <div className="border-2 border-current px-2 py-1 text-xs font-semibold">
                    {card.energy} EN
                </div>
            </div>

            <div className="text-xs leading-5">{formatCardDetails(card)}</div>

            <div className="mt-auto flex flex-wrap gap-1.5">
                {card.tags.map((tag) => (
                    <span key={tag} className="border-2 border-current px-2 py-1 text-[10px] font-semibold uppercase">
                        {tag}
                    </span>
                ))}
            </div>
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

type BattlefieldUnitProps = {
    label: string;
    healthLabel: string;
    role: 'player' | 'dummy';
    style: CSSProperties;
    isSelected?: boolean;
    onSelect?: () => void;
};

function BattlefieldUnit({ label, healthLabel, role, style, isSelected = false, onSelect }: BattlefieldUnitProps)
{
    const unitContent = (
        <div className="relative flex flex-col items-center">
            <div className="mb-3 w-[124px]">
                <div className="mb-1 border-[3px] border-black bg-white/90 px-2 py-1 text-center text-sm font-semibold">
                    {healthLabel}
                </div>
                <div className="h-5 border-[3px] border-black bg-[#4f0808] p-[2px]">
                    <div className="h-full w-full bg-[#de2a2a]" />
                </div>
            </div>

            <div className="relative flex h-[132px] w-[108px] items-end justify-center">
                {isSelected ? (
                    <>
                        <div className="absolute left-2 top-3 h-5 w-5 border-l-[4px] border-t-[4px] border-black" />
                        <div className="absolute right-2 top-3 h-5 w-5 border-r-[4px] border-t-[4px] border-black" />
                        <div className="absolute bottom-4 left-2 h-5 w-5 border-b-[4px] border-l-[4px] border-black" />
                        <div className="absolute bottom-4 right-2 h-5 w-5 border-b-[4px] border-r-[4px] border-black" />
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
                onClick={onSelect}
                className={`absolute -translate-x-1/2 -translate-y-1/2 ${isSelected ? 'scale-[1.03]' : 'hover:scale-[1.02]'}`}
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
                <section className="border-[3px] border-black p-3 sm:p-4">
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

                <section className="flex min-h-0 flex-1 flex-col border-[3px] border-black p-3 sm:p-4">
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
                <section className="flex min-h-0 flex-1 flex-col border-[3px] border-black p-3 sm:p-4">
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

                <section className="border-[3px] border-black p-3 sm:p-4">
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
    payloadHandCard: CombatCard | null;
    supportHandCards: CombatCard[];
    nextCard: CombatCard | null;
    nextRefillInMs: number | null;
    battleTimerLabel: string;
    elixirPhaseLabel: string;
    selectedTargetId: TrainingDummyId;
    battleSlots: BattleSlots;
    queuedEnergyCost: number;
    canExecuteAttack: boolean;
    onTargetSelect: (targetId: TrainingDummyId) => void;
    onHandCardClick: (cardId: string) => void;
    onHandCardDragStart: (event: DragEvent<HTMLButtonElement>, cardId: string) => void;
    onBattleSlotDragOver: (event: DragEvent<HTMLElement>) => void;
    onBattleSlotDrop: (event: DragEvent<HTMLElement>, slotId: BattleSlotId) => void;
    onClearBattleSlot: (slotId: BattleSlotId) => void;
    onExecuteAttack: () => void;
};

function BattleScreen({
    battleSession,
    payloadHandCard,
    supportHandCards,
    nextCard,
    nextRefillInMs,
    battleTimerLabel,
    elixirPhaseLabel,
    selectedTargetId,
    battleSlots,
    queuedEnergyCost,
    canExecuteAttack,
    onTargetSelect,
    onHandCardClick,
    onHandCardDragStart,
    onBattleSlotDragOver,
    onBattleSlotDrop,
    onClearBattleSlot,
    onExecuteAttack
}: BattleScreenProps)
{
    const assignedCardIds = Object.values(battleSlots).filter((cardId): cardId is string => cardId !== null);
    const supportSlots = Array.from({ length: MAX_VISIBLE_HAND_SIZE - 1 }, (_, index) => supportHandCards[index] ?? null);
    const selectedTargetLabel = getTrainingDummyLabel(selectedTargetId);

    const getSlotCard = (slotId: BattleSlotId) => {
        const cardId = battleSlots[slotId];

        return cardId ? combatCardMap.get(cardId) ?? null : null;
    };

    return (
        <div className="flex min-h-0 flex-1 overflow-hidden border-[3px] border-black bg-black">
            <section className="relative min-h-0 flex-1 overflow-hidden bg-[#7fd03e]">
                <div className="absolute inset-x-0 top-0 h-[18%] bg-[#92e34c]" />
                <div className="absolute inset-x-0 bottom-0 h-[30%] bg-[#73c337]" />

                <button
                    type="button"
                    className="absolute left-5 top-5 z-20 border-[4px] border-black bg-[#da2626] px-6 py-5 text-2xl font-black uppercase text-white shadow-[6px_6px_0_0_#000000]"
                >
                    Flee
                </button>

                <button
                    type="button"
                    aria-label="Battle menu"
                    className="absolute right-5 top-5 z-20 flex h-16 w-16 items-center justify-center border-[4px] border-black bg-[#f6d46f] text-3xl font-black shadow-[4px_4px_0_0_#000000]"
                >
                    +
                </button>

                <BattlefieldTree style={{ left: '1%', top: '-1%' }} scale={0.9} />
                <BattlefieldTree style={{ left: '23%', top: '2%' }} scale={0.82} />
                <BattlefieldTree style={{ left: '50%', top: '0%' }} scale={0.88} />
                <BattlefieldTree style={{ left: '3%', bottom: '-9%' }} scale={1.2} />
                <BattlefieldTree style={{ left: '18%', bottom: '-11%' }} scale={1.5} />
                <BattlefieldTree style={{ left: '49%', bottom: '-12%' }} scale={1.45} />
                <BattlefieldTree style={{ right: '1%', bottom: '-10%' }} scale={1.42} />
                <BattlefieldRock style={{ left: '43%', top: '15%' }} scale={1.3} />
                <BattlefieldRock style={{ left: '48%', top: '22%' }} scale={0.9} />
                <BattlefieldFlower style={{ left: '19%', top: '46%' }} />
                <BattlefieldFlower style={{ left: '54%', top: '76%' }} />
                <BattlefieldFlower style={{ left: '72%', top: '30%' }} />
                <div className="absolute left-[2%] top-[48%] h-10 w-10 border-[4px] border-[#70c735] bg-[#7cd13c]" />
                <div className="absolute left-[1%] top-[59%] h-14 w-14 border-[4px] border-[#70c735] bg-[#7cd13c]" />

                <BattlefieldUnit
                    label="You"
                    healthLabel="100/100"
                    role="player"
                    style={{ left: '32%', top: '53%' }}
                />

                {TRAINING_DUMMIES.map((dummy) => (
                    <BattlefieldUnit
                        key={dummy.id}
                        label={dummy.label}
                        healthLabel={dummy.healthLabel}
                        role="dummy"
                        style={dummy.style}
                        isSelected={selectedTargetId === dummy.id}
                        onSelect={() => onTargetSelect(dummy.id)}
                    />
                ))}
                <div className="absolute left-3 top-3 z-30 right-[88px] xl:right-[332px]">
                    <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
                        <div className="border-[3px] border-black bg-[#fff8dd]/95 px-3 py-2 backdrop-blur-sm">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Energy</div>
                            <div className="text-xl font-semibold">{formatEnergy(battleSession.energy)} / {MAX_BATTLE_ENERGY}</div>
                        </div>
                        <div className="border-[3px] border-black bg-[#fff8dd]/95 px-3 py-2 backdrop-blur-sm">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Battle Time</div>
                            <div className="text-xl font-semibold">{battleTimerLabel}</div>
                        </div>
                        <div className="border-[3px] border-black bg-[#fff8dd]/95 px-3 py-2 backdrop-blur-sm">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Elixir</div>
                            <div className="text-lg font-semibold">{elixirPhaseLabel}</div>
                        </div>
                        <div className="border-[3px] border-black bg-[#fff8dd]/95 px-3 py-2 backdrop-blur-sm">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Target</div>
                            <div className="text-lg font-semibold">{selectedTargetLabel}</div>
                        </div>
                    </div>
                </div>

                <aside className="absolute bottom-3 right-3 z-30 flex w-[300px] max-w-[calc(100vw-24px)] flex-col gap-3 xl:top-24">
                    <section className="border-[3px] border-black bg-[#efe5c4]/95 p-3 backdrop-blur-sm">
                        <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.18em]">Attack Stack</div>
                        <div className="mb-3 border-[3px] border-black bg-[#fff8dd] px-3 py-2">
                            <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Queued Cost</div>
                            <div className="text-2xl font-semibold">{queuedEnergyCost} EN</div>
                        </div>

                        <div className="flex flex-col gap-2">
                            {BATTLE_SLOT_IDS.map((slotId) => {
                                const card = getSlotCard(slotId);
                                const label = slotId === 'payload'
                                    ? 'Payload'
                                    : slotId === 'modifier-1'
                                        ? 'Modifier 1'
                                        : 'Modifier 2';

                                return (
                                    <button
                                        key={slotId}
                                        type="button"
                                        onClick={() => onClearBattleSlot(slotId)}
                                        onDragOver={onBattleSlotDragOver}
                                        onDrop={(event) => onBattleSlotDrop(event, slotId)}
                                        className="flex min-h-[84px] flex-col items-start justify-center border-[3px] border-black bg-white px-3 py-3 text-left"
                                    >
                                        <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">{label}</div>
                                        {card ? (
                                            <>
                                                <div className="mt-1 text-lg font-semibold leading-tight">{card.name}</div>
                                                <div className="text-xs font-semibold uppercase">
                                                    {formatTypeName(card.type)} · {card.energy} EN
                                                </div>
                                            </>
                                        ) : (
                                            <div className="mt-1 text-base font-semibold opacity-65">
                                                {slotId === 'payload' ? 'Drop a payload card' : 'Drop a modifier card'}
                                            </div>
                                        )}
                                    </button>
                                );
                            })}
                        </div>

                        <button
                            type="button"
                            onClick={onExecuteAttack}
                            disabled={!canExecuteAttack}
                            className={`mt-3 h-12 w-full border-[3px] border-black text-lg font-semibold ${
                                canExecuteAttack ? 'bg-black text-white' : 'bg-white opacity-45'
                            }`}
                        >
                            Attack {selectedTargetLabel}
                        </button>
                    </section>

                    <section className="border-[3px] border-black bg-[#efe5c4]/95 p-3 backdrop-blur-sm">
                        <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.18em]">Cycle</div>
                        <div className="mb-3 grid gap-2 sm:grid-cols-2">
                            <div className="border-[3px] border-black bg-white px-3 py-2 font-semibold">
                                Hand: {getVisibleHandCardIds(battleSession).length} / {MAX_VISIBLE_HAND_SIZE}
                            </div>
                            <div className="border-[3px] border-black bg-white px-3 py-2 font-semibold">
                                Refill: {formatCooldown(nextRefillInMs)}
                            </div>
                        </div>
                        <div className="mb-3">
                            <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em]">Next Card</div>
                            <NextCardPreview card={nextCard} />
                        </div>
                        <div className="max-h-[96px] overflow-y-auto pr-1">
                            <div className="flex flex-col gap-2">
                                {battleSession.battleLog.map((entry, index) => (
                                    <div key={`${entry}-${index}`} className="border-[3px] border-black bg-white px-3 py-2 text-sm font-semibold">
                                        {entry}
                                    </div>
                                ))}
                            </div>
                        </div>
                    </section>
                </aside>

                <section className="absolute bottom-3 left-3 z-30 right-[315px] hidden xl:block">
                    <div className="border-[3px] border-black bg-[#efe5c4]/95 p-3 backdrop-blur-sm">
                        <div className="mb-3 flex items-end justify-between gap-3">
                            <div>
                                <div className="text-[11px] font-semibold uppercase tracking-[0.18em]">Battle Hand</div>
                                <div className="text-xl font-semibold">Payload + support cycle</div>
                            </div>
                            <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-right">
                                {battleSession.pendingRefillCount > 0 && nextRefillInMs !== null
                                    ? `Next support in ${formatCooldown(nextRefillInMs)}`
                                    : 'Drag or click cards into the stack'}
                            </div>
                        </div>

                        <div className="overflow-x-auto pb-1">
                            <div className="flex min-w-max gap-3">
                                <div className="flex w-[180px] shrink-0 flex-col border-[3px] border-black bg-white p-3">
                                    <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em]">Payload</div>
                                    {payloadHandCard === null ? (
                                        <div className="flex min-h-[180px] flex-1 items-center justify-center border-[3px] border-dashed border-black px-4 text-center text-base font-semibold">
                                            No payload card
                                        </div>
                                    ) : (
                                        <BattleHandCard
                                            card={payloadHandCard}
                                            isPlayable={battleSession.energy >= payloadHandCard.energy}
                                            isAssigned={assignedCardIds.includes(payloadHandCard.id)}
                                            onClick={onHandCardClick}
                                            onDragStart={onHandCardDragStart}
                                        />
                                    )}
                                </div>

                                {supportSlots.map((card, index) => {
                                    if (card === null) {
                                        return (
                                            <div
                                                key={`support-slot-${index}`}
                                                className="flex w-[180px] shrink-0 flex-col border-[3px] border-black bg-white p-3"
                                            >
                                                <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em]">Support {index + 1}</div>
                                                <div className="flex min-h-[180px] flex-1 items-center justify-center border-[3px] border-dashed border-black px-4 text-center text-base font-semibold">
                                                    {nextRefillInMs !== null ? `Waiting ${formatCooldown(nextRefillInMs)}` : 'Support slot ready'}
                                                </div>
                                            </div>
                                        );
                                    }

                                    return (
                                        <div key={card.id} className="flex w-[180px] shrink-0 flex-col border-[3px] border-black bg-white p-3">
                                            <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.18em]">Support {index + 1}</div>
                                            <BattleHandCard
                                                card={card}
                                                isPlayable={battleSession.energy >= card.energy}
                                                isAssigned={assignedCardIds.includes(card.id)}
                                                onClick={onHandCardClick}
                                                onDragStart={onHandCardDragStart}
                                            />
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </div>
                </section>
            </section>
        </div>
    );
}

function App()
{
    const [selectedDomain, setSelectedDomain] = useState<string | null>(null);
    const [selectedCardIds, setSelectedCardIds] = useState<string[]>([]);
    const [cardTypeFilter, setCardTypeFilter] = useState<CardTypeFilter>('all');
    const [battleSession, setBattleSession] = useState<BattleSession | null>(null);
    const [selectedTargetId, setSelectedTargetId] = useState<TrainingDummyId>(DEFAULT_TRAINING_DUMMY_ID);
    const [battleSlots, setBattleSlots] = useState<BattleSlots>({
        payload: null,
        'modifier-1': null,
        'modifier-2': null
    });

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
    const queuedCardIds = Object.values(battleSlots).filter((cardId): cardId is string => cardId !== null);
    const queuedCards = queuedCardIds.flatMap((cardId) => {
        const card = combatCardMap.get(cardId);

        return card ? [card] : [];
    });
    const queuedEnergyCost = queuedCards.reduce((sum, card) => sum + card.energy, 0);
    const hasQueuedPayload = battleSlots.payload !== null;
    const canExecuteAttack = battleSession !== null
        && hasQueuedPayload
        && queuedEnergyCost <= battleSession.energy;
    const selectedTargetLabel = getTrainingDummyLabel(selectedTargetId);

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

        setBattleSlots((currentSlots) => {
            let hasChanged = false;
            const nextSlots = { ...currentSlots };

            for (const slotId of BATTLE_SLOT_IDS) {
                const cardId = currentSlots[slotId];

                if (cardId !== null && !getVisibleHandCardIds(battleSession).includes(cardId)) {
                    nextSlots[slotId] = null;
                    hasChanged = true;
                }
            }

            return hasChanged ? nextSlots : currentSlots;
        });
    }, [battleSession]);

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

        setSelectedTargetId(DEFAULT_TRAINING_DUMMY_ID);
        setBattleSession(createBattleSession(selectedCardIds, Date.now(), combatCardMap));
        setBattleSlots({
            payload: null,
            'modifier-1': null,
            'modifier-2': null
        });
    };

    const handleHandCardDragStart = (event: DragEvent<HTMLButtonElement>, cardId: string) => {
        event.dataTransfer.setData('text/plain', cardId);
        event.dataTransfer.effectAllowed = 'move';
    };

    const handleBattleSlotDragOver = (event: DragEvent<HTMLElement>) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
    };

    const assignCardToBattleSlot = (cardId: string, slotId: BattleSlotId) => {
        if (battleSession === null) {
            return;
        }

        const card = combatCardMap.get(cardId);

        if (!card || !getVisibleHandCardIds(battleSession).includes(cardId)) {
            return;
        }

        const expectsType = slotId === 'payload' ? 'payload' : 'modifier';

        if (card.type !== expectsType) {
            return;
        }

        setBattleSlots((currentSlots) => {
            const nextSlots = { ...currentSlots };

            for (const currentSlotId of BATTLE_SLOT_IDS) {
                if (nextSlots[currentSlotId] === cardId) {
                    nextSlots[currentSlotId] = null;
                }
            }

            nextSlots[slotId] = cardId;

            return nextSlots;
        });
    };

    const handleBattleSlotDrop = (event: DragEvent<HTMLElement>, slotId: BattleSlotId) => {
        event.preventDefault();

        assignCardToBattleSlot(event.dataTransfer.getData('text/plain'), slotId);
    };

    const handleClearBattleSlot = (slotId: BattleSlotId) => {
        setBattleSlots((currentSlots) => ({
            ...currentSlots,
            [slotId]: null
        }));
    };

    const handleHandCardClick = (cardId: string) => {
        const assignedSlotId = BATTLE_SLOT_IDS.find((slotId) => battleSlots[slotId] === cardId);

        if (assignedSlotId) {
            handleClearBattleSlot(assignedSlotId);
            return;
        }

        const card = combatCardMap.get(cardId);

        if (!card || battleSession === null || !getVisibleHandCardIds(battleSession).includes(cardId)) {
            return;
        }

        if (card.type === 'payload') {
            assignCardToBattleSlot(cardId, 'payload');
            return;
        }

        const firstEmptyModifierSlot = (['modifier-1', 'modifier-2'] as const).find((slotId) => battleSlots[slotId] === null);

        if (firstEmptyModifierSlot) {
            assignCardToBattleSlot(cardId, firstEmptyModifierSlot);
        }
    };

    const handleExecuteAttack = () => {
        setBattleSession((currentSession) => {
            if (currentSession === null) {
                return currentSession;
            }

            return playBattleCards(currentSession, queuedCardIds, selectedTargetLabel, Date.now(), combatCardMap);
        });

        setBattleSlots({
            payload: null,
            'modifier-1': null,
            'modifier-2': null
        });
    };

    return (
        <div id="app" className="h-screen overflow-hidden bg-stone-100 text-black">
            <div className="flex h-full w-full flex-col gap-4 border-[3px] border-black bg-white p-3 sm:p-4">
                {battleSession === null ? (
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
                ) : (
                    <BattleScreen
                        battleSession={battleSession}
                        payloadHandCard={payloadHandCard}
                        supportHandCards={supportHandCards}
                        nextCard={nextCard}
                        nextRefillInMs={nextRefillInMs}
                        battleTimerLabel={battleTimerLabel}
                        elixirPhaseLabel={currentElixirPhase?.label ?? 'Single Elixir'}
                        selectedTargetId={selectedTargetId}
                        battleSlots={battleSlots}
                        queuedEnergyCost={queuedEnergyCost}
                        canExecuteAttack={canExecuteAttack}
                        onTargetSelect={setSelectedTargetId}
                        onHandCardClick={handleHandCardClick}
                        onHandCardDragStart={handleHandCardDragStart}
                        onBattleSlotDragOver={handleBattleSlotDragOver}
                        onBattleSlotDrop={handleBattleSlotDrop}
                        onClearBattleSlot={handleClearBattleSlot}
                        onExecuteAttack={handleExecuteAttack}
                    />
                )}
            </div>
        </div>
    );
}

export default App;
