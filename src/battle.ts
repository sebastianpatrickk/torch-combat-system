import type { CombatCard } from './cards';

export const MAX_VISIBLE_HAND_SIZE = 5;
export const MAX_BATTLE_ENERGY = 10;
export const STARTING_BATTLE_ENERGY = 5;

const MAX_BATTLE_LOG_ITEMS = 5;
const MAX_VISIBLE_PAYLOAD_CARDS = 2;
const MAX_VISIBLE_MODIFIER_CARDS = 3;
const SINGLE_ELIXIR_PER_MS = 1 / 2800;
const DOUBLE_ELIXIR_PER_MS = 1 / 1400;
const TRIPLE_ELIXIR_PER_MS = 1 / 900;

export type ElixirPhaseKey = 'single' | 'double' | 'double-overtime' | 'triple';

export type ElixirPhase = {
    key: ElixirPhaseKey;
    label: string;
    energyPerMs: number;
    refillDelayMs: number;
};

export type BattleSession = {
    deckOrderCardIds: string[];
    payloadHandCardIds: string[];
    modifierHandCardIds: string[];
    nextCardId: string | null;
    cycleQueueCardIds: string[];
    pendingRefillCount: number;
    nextRefillAt: number | null;
    energy: number;
    battleStartedAt: number;
    lastUpdatedAt: number;
    battleLog: string[];
};

type CardLookup = Map<string, CombatCard>;

const getCard = (cardId: string, cardMap: CardLookup) => {
    const card = cardMap.get(cardId);

    if (!card) {
        throw new Error(`Card ${cardId} is missing from the card map.`);
    }

    return card;
};

const isPayloadCard = (cardId: string, cardMap: CardLookup) => {
    return getCard(cardId, cardMap).type === 'payload';
};

const isModifierCard = (cardId: string, cardMap: CardLookup) => {
    return getCard(cardId, cardMap).type === 'modifier';
};

const createShuffledDeckOrder = (deckCardIds: string[]) => {
    const uniqueDeckCardIds = deckCardIds.filter((cardId, index) => deckCardIds.indexOf(cardId) === index);
    const shuffledCardIds = [...uniqueDeckCardIds];

    for (let index = shuffledCardIds.length - 1; index > 0; index -= 1) {
        const swapIndex = Math.floor(Math.random() * (index + 1));
        const currentCardId = shuffledCardIds[index];

        shuffledCardIds[index] = shuffledCardIds[swapIndex];
        shuffledCardIds[swapIndex] = currentCardId;
    }

    return shuffledCardIds;
};

const getElapsedBattleMs = (session: BattleSession, now: number) => {
    return Math.max(0, now - session.battleStartedAt);
};

const getPhaseForElapsedMs = (elapsedBattleMs: number): ElixirPhase => {
    if (elapsedBattleMs < 120000) {
        return {
            key: 'single',
            label: 'Single Elixir',
            energyPerMs: SINGLE_ELIXIR_PER_MS,
            refillDelayMs: 2000
        };
    }

    if (elapsedBattleMs < 180000) {
        return {
            key: 'double',
            label: 'Double Elixir',
            energyPerMs: DOUBLE_ELIXIR_PER_MS,
            refillDelayMs: 1000
        };
    }

    if (elapsedBattleMs < 240000) {
        return {
            key: 'double-overtime',
            label: 'Double Overtime',
            energyPerMs: DOUBLE_ELIXIR_PER_MS,
            refillDelayMs: 1000
        };
    }

    return {
        key: 'triple',
        label: 'Triple Elixir',
        energyPerMs: TRIPLE_ELIXIR_PER_MS,
        refillDelayMs: 500
    };
};

const getNextPhaseBoundaryOffset = (elapsedBattleMs: number) => {
    if (elapsedBattleMs < 120000) {
        return 120000;
    }

    if (elapsedBattleMs < 180000) {
        return 180000;
    }

    if (elapsedBattleMs < 240000) {
        return 240000;
    }

    return null;
};

const getGeneratedEnergy = (battleStartedAt: number, startTime: number, endTime: number) => {
    let generatedEnergy = 0;
    let currentTime = startTime;

    while (currentTime < endTime) {
        const elapsedBattleMs = Math.max(0, currentTime - battleStartedAt);
        const phase = getPhaseForElapsedMs(elapsedBattleMs);
        const nextBoundaryOffset = getNextPhaseBoundaryOffset(elapsedBattleMs);
        const nextBoundaryTime = nextBoundaryOffset === null
            ? endTime
            : Math.min(endTime, battleStartedAt + nextBoundaryOffset);

        generatedEnergy += (nextBoundaryTime - currentTime) * phase.energyPerMs;
        currentTime = nextBoundaryTime;
    }

    return generatedEnergy;
};

const promoteNextCard = (session: BattleSession) => {
    const nextQueueCardIds = [...session.cycleQueueCardIds];

    return {
        nextCardId: nextQueueCardIds.shift() ?? null,
        cycleQueueCardIds: nextQueueCardIds
    };
};

const drawNextModifierCard = (session: BattleSession): BattleSession => {
    if (session.nextCardId === null || session.modifierHandCardIds.length >= MAX_VISIBLE_MODIFIER_CARDS) {
        return session;
    }

    const promoted = promoteNextCard(session);

    return {
        ...session,
        modifierHandCardIds: [...session.modifierHandCardIds, session.nextCardId],
        nextCardId: promoted.nextCardId,
        cycleQueueCardIds: promoted.cycleQueueCardIds
    };
};

const pullModifierIntoVisibleRow = (session: BattleSession, cardMap: CardLookup): BattleSession => {
    if (session.modifierHandCardIds.length >= MAX_VISIBLE_MODIFIER_CARDS) {
        return session;
    }

    if (session.nextCardId !== null && isModifierCard(session.nextCardId, cardMap)) {
        return drawNextModifierCard(session);
    }

    const modifierQueueIndex = session.cycleQueueCardIds.findIndex((cardId) => isModifierCard(cardId, cardMap));

    if (modifierQueueIndex === -1) {
        return session;
    }

    const nextQueueCardIds = [...session.cycleQueueCardIds];
    const [modifierCardId] = nextQueueCardIds.splice(modifierQueueIndex, 1);

    return {
        ...session,
        modifierHandCardIds: modifierCardId === undefined
            ? session.modifierHandCardIds
            : [...session.modifierHandCardIds, modifierCardId],
        cycleQueueCardIds: nextQueueCardIds
    };
};

const pullPayloadIntoVisibleRow = (session: BattleSession, cardMap: CardLookup): BattleSession => {
    if (session.payloadHandCardIds.length >= MAX_VISIBLE_PAYLOAD_CARDS) {
        return session;
    }

    if (session.nextCardId !== null && isPayloadCard(session.nextCardId, cardMap)) {
        const promoted = promoteNextCard(session);

        return {
            ...session,
            payloadHandCardIds: [...session.payloadHandCardIds, session.nextCardId],
            nextCardId: promoted.nextCardId,
            cycleQueueCardIds: promoted.cycleQueueCardIds
        };
    }

    const payloadQueueIndex = session.cycleQueueCardIds.findIndex((cardId) => isPayloadCard(cardId, cardMap));

    if (payloadQueueIndex === -1) {
        return session;
    }

    const nextQueueCardIds = [...session.cycleQueueCardIds];
    const [payloadCardId] = nextQueueCardIds.splice(payloadQueueIndex, 1);

    return {
        ...session,
        payloadHandCardIds: payloadCardId === undefined
            ? session.payloadHandCardIds
            : [...session.payloadHandCardIds, payloadCardId],
        cycleQueueCardIds: nextQueueCardIds
    };
};

const fillPayloadHand = (session: BattleSession, cardMap: CardLookup): BattleSession => {
    let updatedSession = { ...session };

    while (updatedSession.payloadHandCardIds.length < MAX_VISIBLE_PAYLOAD_CARDS) {
        const nextSession = pullPayloadIntoVisibleRow(updatedSession, cardMap);

        if (nextSession === updatedSession) {
            break;
        }

        updatedSession = nextSession;
    }

    return updatedSession;
};

const fillModifierHand = (session: BattleSession, cardMap: CardLookup): BattleSession => {
    let updatedSession = { ...session };

    while (updatedSession.modifierHandCardIds.length < MAX_VISIBLE_MODIFIER_CARDS) {
        const nextSession = pullModifierIntoVisibleRow(updatedSession, cardMap);

        if (nextSession === updatedSession) {
            break;
        }

        updatedSession = nextSession;
    }

    return updatedSession;
};

export const ensurePayloadVisible = (session: BattleSession, cardMap: CardLookup): BattleSession => {
    return fillModifierHand(fillPayloadHand(session, cardMap), cardMap);
};

export const getVisibleHandCardIds = (session: BattleSession) => {
    return [...session.payloadHandCardIds, ...session.modifierHandCardIds];
};

const scheduleNextRefill = (session: BattleSession, refillFromTime: number) => {
    if (session.pendingRefillCount <= 0) {
        return {
            ...session,
            pendingRefillCount: 0,
            nextRefillAt: null
        };
    }

    return {
        ...session,
        nextRefillAt: refillFromTime + getPhaseForElapsedMs(Math.max(0, refillFromTime - session.battleStartedAt)).refillDelayMs
    };
};

export const getCurrentElixirPhase = (session: BattleSession, now: number) => {
    return getPhaseForElapsedMs(getElapsedBattleMs(session, now));
};

export const getRefillDelayMs = (session: BattleSession, now: number) => {
    return getCurrentElixirPhase(session, now).refillDelayMs;
};

export const createBattleSession = (deckCardIds: string[], now: number, _cardMap: CardLookup): BattleSession => {
    const deckOrderCardIds = createShuffledDeckOrder(deckCardIds);
    const baseSession: BattleSession = {
        deckOrderCardIds,
        payloadHandCardIds: [],
        modifierHandCardIds: [],
        nextCardId: deckOrderCardIds[0] ?? null,
        cycleQueueCardIds: deckOrderCardIds.slice(1),
        pendingRefillCount: 0,
        nextRefillAt: null,
        energy: STARTING_BATTLE_ENERGY,
        battleStartedAt: now,
        lastUpdatedAt: now,
        battleLog: ['Battle started.']
    };

    return ensurePayloadVisible(baseSession, _cardMap);
};

export const advanceBattleSession = (session: BattleSession, now: number, cardMap: CardLookup): BattleSession => {
    const safeNow = Math.max(now, session.lastUpdatedAt);

    let updatedSession: BattleSession = {
        ...session,
        energy: Math.min(
            MAX_BATTLE_ENERGY,
            session.energy + getGeneratedEnergy(session.battleStartedAt, session.lastUpdatedAt, safeNow)
        ),
        lastUpdatedAt: safeNow
    };

    while (updatedSession.pendingRefillCount > 0 && updatedSession.nextRefillAt !== null && updatedSession.nextRefillAt <= safeNow) {
        const refillAt = updatedSession.nextRefillAt;
        const refilledSession = fillModifierHand(updatedSession, cardMap);

        updatedSession = {
            ...refilledSession,
            pendingRefillCount: Math.max(0, refilledSession.pendingRefillCount - 1),
            nextRefillAt: null
        };

        updatedSession = scheduleNextRefill(updatedSession, refillAt);
    }

    return ensurePayloadVisible(updatedSession, cardMap);
};

export const playBattleCards = (
    session: BattleSession,
    cardIds: string[],
    targetLabel: string | null,
    now: number,
    cardMap: CardLookup
): BattleSession => {
    const advancedSession = advanceBattleSession(session, now, cardMap);
    const orderedPlayableCardIds = cardIds.filter((cardId, index) => {
        return cardIds.indexOf(cardId) === index && getVisibleHandCardIds(advancedSession).includes(cardId);
    });

    if (orderedPlayableCardIds.length === 0) {
        return advancedSession;
    }

    const totalEnergyCost = orderedPlayableCardIds.reduce((sum, cardId) => {
        return sum + getCard(cardId, cardMap).energy;
    }, 0);

    if (advancedSession.energy < totalEnergyCost) {
        return advancedSession;
    }

    let updatedSession: BattleSession = {
        ...advancedSession,
        payloadHandCardIds: advancedSession.payloadHandCardIds.filter((cardId) => !orderedPlayableCardIds.includes(cardId)),
        modifierHandCardIds: advancedSession.modifierHandCardIds.filter((cardId) => !orderedPlayableCardIds.includes(cardId)),
        cycleQueueCardIds: [...advancedSession.cycleQueueCardIds, ...orderedPlayableCardIds],
        energy: Math.max(0, advancedSession.energy - totalEnergyCost),
        lastUpdatedAt: now,
        battleLog: [
            `Played ${orderedPlayableCardIds.length} card${orderedPlayableCardIds.length === 1 ? '' : 's'} for ${totalEnergyCost} energy${targetLabel ? ` at ${targetLabel}` : ''}.`,
            ...advancedSession.battleLog
        ].slice(0, MAX_BATTLE_LOG_ITEMS)
    };

    updatedSession = ensurePayloadVisible(updatedSession, cardMap);

    const additionalPendingRefills = Math.max(0, orderedPlayableCardIds.length - 1);

    updatedSession = {
        ...updatedSession,
        pendingRefillCount: updatedSession.pendingRefillCount + additionalPendingRefills
    };

    if (updatedSession.nextRefillAt === null && updatedSession.pendingRefillCount > 0) {
        updatedSession = scheduleNextRefill(updatedSession, now);
    }

    return updatedSession;
};
