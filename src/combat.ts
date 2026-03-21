import type { CombatCard, ModifierCard, PayloadCard } from './cards';

export type BattleEnemyState = {
    id: string;
    label: string;
    maxHp: number;
    currentHp: number;
    isDead: boolean;
};

export type ResolvedStackDamage = {
    payloadCard: PayloadCard | null;
    modifierCards: ModifierCard[];
    baseDamage: number;
    damageMultiplier: number;
    hitCount: number;
    perHitDamage: number;
    totalDamage: number;
    ignoredEffectTypes: string[];
    ignoredModifierTypes: string[];
};

export type AppliedDamageResult = {
    enemy: BattleEnemyState;
    actualDamage: number;
    defeated: boolean;
};

type CardLookup = Map<string, CombatCard>;

const PARTIAL_DAMAGE_EFFECT_TYPES = new Set([
    'damage_stun',
    'damage_slow',
    'damage_knockback',
    'damage_chain',
    'damage_dot'
]);

const PURE_DAMAGE_EFFECT_TYPES = new Set(['damage']);

export const resolveStackDamage = (cardIds: string[], cardMap: CardLookup): ResolvedStackDamage => {
    const orderedCards = cardIds
        .filter((cardId, index) => cardIds.indexOf(cardId) === index)
        .flatMap((cardId) => {
            const card = cardMap.get(cardId);

            return card ? [card] : [];
        });
    const payloadCard = orderedCards.find((card): card is PayloadCard => card.type === 'payload') ?? null;
    const modifierCards = orderedCards.filter((card): card is ModifierCard => card.type === 'modifier');
    const ignoredEffectTypes: string[] = [];
    const ignoredModifierTypes: string[] = [];

    let baseDamage = 0;

    if (payloadCard !== null) {
        const effectType = payloadCard.effect.type;

        if (PURE_DAMAGE_EFFECT_TYPES.has(effectType)) {
            baseDamage = payloadCard.effect.value ?? 0;
        } else if (PARTIAL_DAMAGE_EFFECT_TYPES.has(effectType)) {
            baseDamage = payloadCard.effect.value ?? 0;
            ignoredEffectTypes.push(effectType);
        } else {
            ignoredEffectTypes.push(effectType);
        }
    }

    let damageMultiplier = 1;
    let hitCount = 1;

    for (const modifierCard of modifierCards) {
        switch (modifierCard.modifier.type) {
            case 'multiply_damage':
                damageMultiplier *= modifierCard.modifier.value ?? 1;
                break;

            case 'repeat':
                hitCount += modifierCard.modifier.times ?? 0;
                break;

            case 'scale_per_modifier':
                damageMultiplier *= 1 + ((modifierCard.modifier.value ?? 0) * modifierCards.length);
                break;

            default:
                ignoredModifierTypes.push(modifierCard.modifier.type);
                break;
        }
    }

    const perHitDamage = baseDamage > 0
        ? Math.max(0, Math.round(baseDamage * damageMultiplier))
        : 0;

    return {
        payloadCard,
        modifierCards,
        baseDamage,
        damageMultiplier,
        hitCount,
        perHitDamage,
        totalDamage: perHitDamage * hitCount,
        ignoredEffectTypes,
        ignoredModifierTypes
    };
};

export const applyDamageToEnemy = (
    enemy: BattleEnemyState,
    resolvedDamage: ResolvedStackDamage
): AppliedDamageResult => {
    if (enemy.isDead) {
        return {
            enemy,
            actualDamage: 0,
            defeated: false
        };
    }

    const actualDamage = Math.min(enemy.currentHp, Math.max(0, resolvedDamage.totalDamage));
    const nextHp = Math.max(0, enemy.currentHp - actualDamage);
    const defeated = enemy.currentHp > 0 && nextHp === 0;

    return {
        enemy: {
            ...enemy,
            currentHp: nextHp,
            isDead: defeated || enemy.isDead
        },
        actualDamage,
        defeated
    };
};
