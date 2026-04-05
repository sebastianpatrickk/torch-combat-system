import { Scene } from 'phaser';
import { EventBus } from '../EventBus';
import type { BattleAttackAnimationRequest, BattlefieldDummyId, BattlefieldDummyState, BattlefieldSnapshot } from '../battlefield';

const DUMMY_LAYOUT: ReadonlyArray<{ id: BattlefieldDummyId; x: number; y: number; }> = [
    { id: 'dummy-1', x: 0.64, y: 0.18 },
    { id: 'dummy-2', x: 0.8, y: 0.41 },
    { id: 'dummy-3', x: 0.66, y: 0.59 }
];

const DEFAULT_SNAPSHOT: BattlefieldSnapshot = {
    allEnemiesDefeated: false,
    player: {
        id: 'player-1',
        label: 'YOU',
        currentHp: 100,
        maxHp: 100,
        shield: 0,
        isDead: false,
        canReceivePotions: true
    },
    dummies: DUMMY_LAYOUT.map((dummy) => ({
        id: dummy.id,
        label: dummy.id.replace('-', ' ').toUpperCase(),
        currentHp: 100,
        maxHp: 100,
        isDead: false,
        isSelected: dummy.id === 'dummy-1',
        stackedCards: []
    }))
};

type PlayerDisplay = {
    container: Phaser.GameObjects.Container;
    hpText: Phaser.GameObjects.Text;
    hpFill: Phaser.GameObjects.Rectangle;
    weaponHandle: Phaser.GameObjects.Rectangle;
    weaponBlade: Phaser.GameObjects.Rectangle;
    shieldText: Phaser.GameObjects.Text;
    bounds: Phaser.Geom.Rectangle;
    homeX: number;
    homeY: number;
};

type DummyDisplay = {
    container: Phaser.GameObjects.Container;
    zone: Phaser.GameObjects.Rectangle;
    stackContainer: Phaser.GameObjects.Container;
    hpText: Phaser.GameObjects.Text;
    hpFill: Phaser.GameObjects.Rectangle;
    selectionMarkers: Phaser.GameObjects.Rectangle[];
    deathMarks: Phaser.GameObjects.Rectangle[];
    bounds: Phaser.Geom.Rectangle;
    homeX: number;
    homeY: number;
};

export class Game extends Scene
{
    private snapshot: BattlefieldSnapshot = DEFAULT_SNAPSHOT;
    private dummyBounds = new Map<BattlefieldDummyId, Phaser.Geom.Rectangle>();
    private dummyDisplays = new Map<BattlefieldDummyId, DummyDisplay>();
    private playerDisplay: PlayerDisplay | null = null;
    private worldLayer: Phaser.GameObjects.Container | null = null;
    private fxLayer: Phaser.GameObjects.Container | null = null;
    private overlayLayer: Phaser.GameObjects.Container | null = null;
    private clearedOverlay: Phaser.GameObjects.Container | null = null;
    private activeAttackId: string | null = null;

    constructor ()
    {
        super('Game');
    }

    create ()
    {
        this.cameras.main.setBackgroundColor(0x7fd03e);

        EventBus.on('battlefield-state-updated', this.handleBattlefieldStateUpdated, this);
        EventBus.on('battle-attack-animation-request', this.handleAttackAnimationRequest, this);
        this.scale.on('resize', this.handleResize, this);
        this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.handleShutdown, this);
        this.events.once(Phaser.Scenes.Events.DESTROY, this.handleShutdown, this);

        this.game.canvas.addEventListener('dragover', this.handleCanvasDragOver);
        this.game.canvas.addEventListener('drop', this.handleCanvasDrop);

        this.renderBattlefield();
        EventBus.emit('current-scene-ready', this);
    }

    private handleBattlefieldStateUpdated (snapshot: BattlefieldSnapshot)
    {
        this.snapshot = snapshot;
        this.syncSnapshotToDisplay();
    }

    private handleAttackAnimationRequest (request: BattleAttackAnimationRequest)
    {
        this.playAttackAnimation(request);
    }

    private handleResize ()
    {
        this.renderBattlefield();
    }

    private handleShutdown ()
    {
        EventBus.off('battlefield-state-updated', this.handleBattlefieldStateUpdated, this);
        EventBus.off('battle-attack-animation-request', this.handleAttackAnimationRequest, this);
        this.scale.off('resize', this.handleResize, this);
        this.game.canvas.removeEventListener('dragover', this.handleCanvasDragOver);
        this.game.canvas.removeEventListener('drop', this.handleCanvasDrop);
    }

    private handleCanvasDragOver = (event: DragEvent) =>
    {
        event.preventDefault();
    };

    private handleCanvasDrop = (event: DragEvent) =>
    {
        event.preventDefault();

        const dragData = this.getDragData(event.dataTransfer);

        if (dragData === null) {
            return;
        }

        const canvasRect = this.game.canvas.getBoundingClientRect();
        const sceneX = ((event.clientX - canvasRect.left) / canvasRect.width) * this.scale.width;
        const sceneY = ((event.clientY - canvasRect.top) / canvasRect.height) * this.scale.height;
        const targetId = DUMMY_LAYOUT.find((dummy) => {
            const dummyState = this.snapshot.dummies.find((entry) => entry.id === dummy.id);
            const bounds = this.dummyBounds.get(dummy.id);

            return bounds !== undefined && dummyState !== undefined && !dummyState.isDead && bounds.contains(sceneX, sceneY);
        })?.id;

        if (dragData.dragType === 'card') {
            if (!targetId) {
                return;
            }

            EventBus.emit('battle-card-dropped-on-target', {
                cardId: dragData.cardId,
                targetId
            });
            return;
        }

        if (dragData.dragType === 'potion' && this.playerDisplay !== null && this.snapshot.player.canReceivePotions && this.playerDisplay.bounds.contains(sceneX, sceneY)) {
            EventBus.emit('battle-potion-dropped-on-target', {
                potionId: dragData.potionId,
                targetId: this.snapshot.player.id
            });
        }
    };

    private getDragData (dataTransfer: DataTransfer | null)
    {
        if (dataTransfer === null) {
            return null;
        }

        const rawJson = dataTransfer.getData('application/json');

        if (rawJson) {
            try {
                const parsed = JSON.parse(rawJson) as { dragType?: string; cardId?: string; potionId?: string; };

                if (parsed.dragType === 'card' && parsed.cardId) {
                    return { dragType: 'card' as const, cardId: parsed.cardId };
                }

                if (parsed.dragType === 'potion' && parsed.potionId) {
                    return { dragType: 'potion' as const, potionId: parsed.potionId };
                }
            } catch {
                return null;
            }
        }

        const cardId = dataTransfer.getData('text/plain');

        if (cardId) {
            return { dragType: 'card' as const, cardId };
        }

        return null;
    }

    private renderBattlefield ()
    {
        this.children.removeAll(true);
        this.dummyBounds.clear();
        this.dummyDisplays.clear();
        this.playerDisplay = null;
        this.worldLayer = this.add.container(0, 0);
        this.fxLayer = this.add.container(0, 0);
        this.overlayLayer = this.add.container(0, 0);
        this.clearedOverlay = null;

        const width = this.scale.width;
        const height = this.scale.height;

        this.drawBackground(width, height);
        this.createPlayer(width, height);

        for (const dummyLayout of DUMMY_LAYOUT) {
            const dummyState = this.snapshot.dummies.find((dummy) => dummy.id === dummyLayout.id);

            if (dummyState) {
                this.createDummy(dummyState, dummyLayout.x * width, dummyLayout.y * height);
            }
        }

        this.createClearedOverlay(width, height);
        this.syncSnapshotToDisplay();
    }

    private drawBackground (width: number, height: number)
    {
        if (!this.worldLayer) {
            return;
        }

        this.worldLayer.add(this.add.rectangle(0, 0, width, height, 0x7fd03e).setOrigin(0));
        this.worldLayer.add(this.add.rectangle(0, 0, width, height * 0.18, 0x92e34c).setOrigin(0));
        this.worldLayer.add(this.add.rectangle(0, height * 0.7, width, height * 0.3, 0x73c337).setOrigin(0));

        this.drawTrees(width, height);
        this.drawFlowers(width, height);
        this.drawRocks(width, height);
    }

    private drawTrees (width: number, height: number)
    {
        if (!this.worldLayer) {
            return;
        }

        const trees = [
            { x: width * 0.04, y: height * 0.02, scale: 0.9 },
            { x: width * 0.27, y: height * 0.03, scale: 0.8 },
            { x: width * 0.53, y: height * 0.025, scale: 0.88 },
            { x: width * 0.05, y: height * 0.9, scale: 1.2 },
            { x: width * 0.2, y: height * 0.89, scale: 1.5 },
            { x: width * 0.53, y: height * 0.91, scale: 1.45 },
            { x: width * 0.94, y: height * 0.9, scale: 1.42 }
        ];

        for (const tree of trees) {
            const trunkWidth = 20 * tree.scale;
            const trunkHeight = 34 * tree.scale;
            this.worldLayer.add(this.add.rectangle(tree.x, tree.y + 28 * tree.scale, trunkWidth, trunkHeight, 0x8d5330).setStrokeStyle(4, 0x000000));
            this.worldLayer.add(this.add.ellipse(tree.x, tree.y, 74 * tree.scale, 54 * tree.scale, 0x2c8b42).setStrokeStyle(4, 0x000000));
            this.worldLayer.add(this.add.ellipse(tree.x - 20 * tree.scale, tree.y + 16 * tree.scale, 48 * tree.scale, 42 * tree.scale, 0x37a14d).setStrokeStyle(4, 0x000000));
            this.worldLayer.add(this.add.ellipse(tree.x + 20 * tree.scale, tree.y + 16 * tree.scale, 48 * tree.scale, 42 * tree.scale, 0x37a14d).setStrokeStyle(4, 0x000000));
        }
    }

    private drawFlowers (width: number, height: number)
    {
        if (!this.worldLayer) {
            return;
        }

        const flowers = [
            { x: width * 0.2, y: height * 0.43 },
            { x: width * 0.55, y: height * 0.82 },
            { x: width * 0.73, y: height * 0.28 }
        ];

        for (const flower of flowers) {
            this.worldLayer.add(this.add.rectangle(flower.x, flower.y - 8, 12, 12, 0xffffff).setStrokeStyle(2, 0x000000));
            this.worldLayer.add(this.add.rectangle(flower.x, flower.y + 8, 12, 12, 0xffffff).setStrokeStyle(2, 0x000000));
            this.worldLayer.add(this.add.rectangle(flower.x - 8, flower.y, 12, 12, 0xffffff).setStrokeStyle(2, 0x000000));
            this.worldLayer.add(this.add.rectangle(flower.x + 8, flower.y, 12, 12, 0xffffff).setStrokeStyle(2, 0x000000));
            this.worldLayer.add(this.add.rectangle(flower.x, flower.y, 12, 12, 0xf5d548).setStrokeStyle(2, 0x000000));
        }
    }

    private drawRocks (width: number, height: number)
    {
        if (!this.worldLayer) {
            return;
        }

        this.worldLayer.add(this.add.ellipse(width * 0.44, height * 0.18, 70, 44, 0xb9c0ca).setStrokeStyle(4, 0x000000));
        this.worldLayer.add(this.add.ellipse(width * 0.49, height * 0.26, 48, 30, 0xb9c0ca).setStrokeStyle(4, 0x000000));
    }

    private createPlayer (width: number, height: number)
    {
        if (!this.worldLayer) {
            return;
        }

        const x = width * 0.32;
        const y = height * 0.55;
        const container = this.add.container(x, y);

        const hpText = this.add.text(0, -86, '100/100', {
            fontFamily: 'monospace',
            fontSize: '18px',
            color: '#111111',
            fontStyle: 'bold'
        }).setOrigin(0.5);
        const shieldText = this.add.text(0, -116, 'Shield 0', {
            fontFamily: 'monospace',
            fontSize: '14px',
            color: '#154a91',
            fontStyle: 'bold'
        }).setOrigin(0.5);
        const hpFill = this.add.rectangle(0, -52, 116, 14, 0xde2a2a);
        const weaponHandle = this.add.rectangle(-30, -20, 38, 14, 0xa75a37).setStrokeStyle(3, 0x000000).setAngle(-38);
        const weaponBlade = this.add.rectangle(-25, -32, 28, 6, 0xd9dee5).setAngle(-38);

        container.add([
            this.add.rectangle(0, -116, 104, 22, 0xd7ebff).setStrokeStyle(3, 0x000000),
            shieldText,
            this.add.rectangle(0, -86, 124, 28, 0xffffff).setStrokeStyle(4, 0x000000),
            hpText,
            this.add.rectangle(0, -52, 124, 22, 0x4f0808).setStrokeStyle(4, 0x000000),
            hpFill,
            weaponHandle,
            weaponBlade,
            this.add.rectangle(4, -35, 34, 34, 0xf6d3a5).setStrokeStyle(3, 0x000000),
            this.add.rectangle(0, 2, 46, 40, 0x51639a).setStrokeStyle(3, 0x000000),
            this.add.rectangle(-28, 8, 14, 18, 0xf6d3a5).setStrokeStyle(3, 0x000000),
            this.add.rectangle(28, 8, 14, 18, 0xf6d3a5).setStrokeStyle(3, 0x000000),
            this.add.rectangle(-11, 40, 14, 32, 0x694228).setStrokeStyle(3, 0x000000),
            this.add.rectangle(11, 40, 14, 32, 0x694228).setStrokeStyle(3, 0x000000),
            this.add.rectangle(0, 78, 70, 36, 0xffffff).setStrokeStyle(4, 0x000000),
            this.add.text(0, 78, 'YOU', {
                fontFamily: 'monospace',
                fontSize: '18px',
                color: '#111111',
                fontStyle: 'bold'
            }).setOrigin(0.5)
        ]);

        this.worldLayer.add(container);
        this.playerDisplay = {
            container,
            hpText,
            hpFill,
            weaponHandle,
            weaponBlade,
            shieldText,
            bounds: new Phaser.Geom.Rectangle(x - 70, y - 126, 140, 210),
            homeX: x,
            homeY: y
        };
    }

    private createDummy (dummyState: BattlefieldDummyState, x: number, y: number)
    {
        if (!this.worldLayer) {
            return;
        }

        const container = this.add.container(x, y);
        const stackContainer = this.add.container(0, 0);
        const zone = this.add.rectangle(0, -22, 140, 188, 0x000000, 0);
        const hpText = this.add.text(0, -86, `${dummyState.currentHp}/${dummyState.maxHp}`, {
            fontFamily: 'monospace',
            fontSize: '18px',
            color: '#111111',
            fontStyle: 'bold'
        }).setOrigin(0.5);
        const hpFill = this.add.rectangle(0, -52, 116, 14, dummyState.isDead ? 0x767676 : 0xde2a2a);
        const selectionMarkers = [
            this.add.rectangle(-42, -114, 18, 4, 0x000000),
            this.add.rectangle(-49, -104, 4, 18, 0x000000),
            this.add.rectangle(42, -114, 18, 4, 0x000000),
            this.add.rectangle(49, -104, 4, 18, 0x000000),
            this.add.rectangle(-42, 8, 18, 4, 0x000000),
            this.add.rectangle(-49, -2, 4, 18, 0x000000),
            this.add.rectangle(42, 8, 18, 4, 0x000000),
            this.add.rectangle(49, -2, 4, 18, 0x000000)
        ];
        const deathMarks = [
            this.add.rectangle(0, -14, 92, 6, 0x000000).setAngle(45),
            this.add.rectangle(0, -14, 92, 6, 0x000000).setAngle(-45)
        ];

        zone.setInteractive({ useHandCursor: !dummyState.isDead });
        zone.on('pointerdown', () => {
            if (!dummyState.isDead) {
                EventBus.emit('battle-target-selected', dummyState.id);
            }
        });

        container.add([
            zone,
            stackContainer,
            this.add.rectangle(0, -86, 124, 28, 0xffffff).setStrokeStyle(4, 0x000000),
            hpText,
            this.add.rectangle(0, -52, 124, 22, 0x4f0808).setStrokeStyle(4, 0x000000),
            hpFill,
            ...selectionMarkers,
            this.add.circle(0, -26, 14, 0xb87645).setStrokeStyle(3, 0x000000),
            this.add.rectangle(0, 3, 14, 52, 0x915a2f).setStrokeStyle(3, 0x000000),
            this.add.rectangle(0, -6, 60, 16, 0x915a2f).setStrokeStyle(3, 0x000000),
            this.add.rectangle(0, 42, 56, 14, 0xcf9658).setStrokeStyle(3, 0x000000),
            this.add.rectangle(-12, 54, 8, 12, 0x6f4525).setStrokeStyle(3, 0x000000),
            this.add.rectangle(12, 54, 8, 12, 0x6f4525).setStrokeStyle(3, 0x000000),
            this.add.rectangle(0, 98, 110, 38, 0xffffff).setStrokeStyle(4, 0x000000),
            this.add.text(0, 98, dummyState.label.toUpperCase(), {
                fontFamily: 'monospace',
                fontSize: '18px',
                color: '#111111',
                fontStyle: 'bold'
            }).setOrigin(0.5),
            ...deathMarks
        ]);

        this.worldLayer.add(container);

        const bounds = new Phaser.Geom.Rectangle(x - 70, y - 120, 140, 188);

        this.dummyBounds.set(dummyState.id, bounds);
        this.dummyDisplays.set(dummyState.id, {
            container,
            zone,
            stackContainer,
            hpText,
            hpFill,
            selectionMarkers,
            deathMarks,
            bounds,
            homeX: x,
            homeY: y
        });
    }

    private createClearedOverlay (width: number, height: number)
    {
        if (!this.overlayLayer) {
            return;
        }

        const container = this.add.container(width / 2, height * 0.22);

        container.add([
            this.add.rectangle(0, 0, 320, 92, 0xfff8dd).setStrokeStyle(4, 0x000000),
            this.add.text(0, -20, 'BATTLE CLEARED', {
                fontFamily: 'monospace',
                fontSize: '18px',
                color: '#111111',
                fontStyle: 'bold'
            }).setOrigin(0.5),
            this.add.text(0, 25, 'All Dummies Defeated', {
                fontFamily: 'monospace',
                fontSize: '24px',
                color: '#111111',
                fontStyle: 'bold'
            }).setOrigin(0.5)
        ]);

        container.setVisible(false);
        this.overlayLayer.add(container);
        this.clearedOverlay = container;
    }

    private syncSnapshotToDisplay ()
    {
        if (!this.playerDisplay) {
            return;
        }

        const playerHpRatio = Math.max(0, Math.min(1, this.snapshot.player.maxHp > 0 ? this.snapshot.player.currentHp / this.snapshot.player.maxHp : 0));

        this.playerDisplay.hpText.setText(`${this.snapshot.player.currentHp}/${this.snapshot.player.maxHp}`);
        this.playerDisplay.hpFill.setSize(Math.max(0, playerHpRatio * 116), 14);
        this.playerDisplay.hpFill.setPosition(-58 + ((playerHpRatio * 116) / 2), -52);
        this.playerDisplay.shieldText.setText(`Shield ${this.snapshot.player.shield}`);
        this.playerDisplay.shieldText.setVisible(this.snapshot.player.shield > 0);
        this.playerDisplay.container.setAlpha(this.snapshot.player.isDead ? 0.55 : 1);

        for (const dummyState of this.snapshot.dummies) {
            const display = this.dummyDisplays.get(dummyState.id);

            if (!display) {
                continue;
            }

            const hpRatio = Math.max(0, Math.min(1, dummyState.maxHp > 0 ? dummyState.currentHp / dummyState.maxHp : 0));

            display.hpText.setText(`${dummyState.currentHp}/${dummyState.maxHp}`);
            display.hpFill.setSize(Math.max(0, hpRatio * 116), 14);
            display.hpFill.setPosition(-58 + ((hpRatio * 116) / 2), -52);
            display.hpFill.setFillStyle(dummyState.isDead ? 0x767676 : 0xde2a2a, 1);
            display.container.setAlpha(dummyState.isDead ? 0.55 : 1);
            display.container.setAngle(dummyState.isDead ? 7 : 0);
            display.zone.disableInteractive();

            if (!dummyState.isDead) {
                display.zone.setInteractive({ useHandCursor: true });
            }

            display.selectionMarkers.forEach((marker) => {
                marker.setVisible(dummyState.isSelected && !dummyState.isDead);
            });
            display.deathMarks.forEach((mark) => {
                mark.setVisible(dummyState.isDead);
            });
            this.syncDummyStack(display.stackContainer, dummyState.stackedCards);
            this.dummyBounds.set(dummyState.id, display.bounds);
        }

        if (this.clearedOverlay) {
            this.clearedOverlay.setVisible(this.snapshot.allEnemiesDefeated);
        }
    }

    private syncDummyStack (stackContainer: Phaser.GameObjects.Container, cards: BattlefieldDummyState['stackedCards'])
    {
        stackContainer.removeAll(true);

        cards.forEach((card, index) => {
            const offsetX = (index - ((cards.length - 1) / 2)) * 26;
            const offsetY = -124 - (index * 8);
            const fillColor = card.type === 'payload' ? 0xfcf3d7 : 0xe6edf9;
            const stackTile = this.add.rectangle(offsetX, offsetY, 42, 42, fillColor).setStrokeStyle(3, 0x000000);
            const stackText = this.add.text(offsetX, offsetY, card.initials, {
                fontFamily: 'monospace',
                fontSize: '15px',
                color: '#111111',
                fontStyle: 'bold'
            }).setOrigin(0.5);

            stackContainer.add([stackTile, stackText]);
        });
    }

    private playAttackAnimation (request: BattleAttackAnimationRequest)
    {
        const playerDisplay = this.playerDisplay;
        const targetDisplay = this.dummyDisplays.get(request.targetId);

        if (!playerDisplay || !targetDisplay) {
            EventBus.emit('battle-attack-animation-impact', { attackId: request.attackId });
            EventBus.emit('battle-attack-animation-complete', { attackId: request.attackId });
            return;
        }

        if (this.activeAttackId !== null) {
            this.tweens.killTweensOf(playerDisplay.container);
        }

        this.activeAttackId = request.attackId;

        const playerOrigin = new Phaser.Math.Vector2(playerDisplay.homeX, playerDisplay.homeY);
        const targetImpact = new Phaser.Math.Vector2(targetDisplay.homeX - 58, targetDisplay.homeY - 12);
        const lungePoint = playerOrigin.clone().lerp(targetImpact, 0.78);
        const slashCount = Math.max(1, Math.min(request.hitCount, 3));
        let impactEmitted = false;

        playerDisplay.container.setPosition(playerOrigin.x, playerOrigin.y);
        playerDisplay.container.setScale(1, 1);
        playerDisplay.weaponHandle.setAngle(-38);
        playerDisplay.weaponBlade.setAngle(-38);

        const emitImpact = () => {
            if (impactEmitted) {
                return;
            }

            impactEmitted = true;
            EventBus.emit('battle-attack-animation-impact', { attackId: request.attackId });
            this.playDummyImpact(targetDisplay, request);
            this.spawnSlashBurst(targetImpact, slashCount);
        };

        this.tweens.add({
            targets: playerDisplay.container,
            x: lungePoint.x,
            y: lungePoint.y,
            duration: request.timings?.lungeMs ?? 170,
            ease: 'Cubic.easeOut',
            onStart: () => {
                this.tweens.add({
                    targets: [playerDisplay.weaponHandle, playerDisplay.weaponBlade],
                    angle: 18,
                    duration: 90,
                    ease: 'Quad.easeOut'
                });
            },
            onComplete: () => {
                emitImpact();
                this.tweens.add({
                    targets: [playerDisplay.weaponHandle, playerDisplay.weaponBlade],
                    angle: -58,
                    duration: request.timings?.impactMs ?? 80,
                    yoyo: true,
                    ease: 'Quad.easeInOut'
                });

                this.tweens.add({
                    targets: playerDisplay.container,
                    x: playerOrigin.x,
                    y: playerOrigin.y,
                    duration: request.timings?.returnMs ?? 190,
                    ease: 'Cubic.easeInOut',
                    onComplete: () => {
                        playerDisplay.container.setScale(1, 1);
                        playerDisplay.weaponHandle.setAngle(-38);
                        playerDisplay.weaponBlade.setAngle(-38);
                        this.activeAttackId = null;
                        EventBus.emit('battle-attack-animation-complete', { attackId: request.attackId });
                    }
                });
            }
        });
    }

    private playDummyImpact (dummyDisplay: DummyDisplay, request: BattleAttackAnimationRequest)
    {
        if (request.effects?.cameraShake !== false) {
            this.cameras.main.shake(90, 0.003);
        }

        this.tweens.killTweensOf(dummyDisplay.container);
        this.tweens.add({
            targets: dummyDisplay.container,
            x: dummyDisplay.homeX + 16,
            y: dummyDisplay.homeY - 6,
            duration: 70,
            yoyo: true,
            ease: 'Quad.easeOut',
            repeat: Math.max(0, Math.min(request.hitCount - 1, 1))
        });

        if (request.effects?.hitFlash === false || !this.fxLayer) {
            return;
        }

        const flash = this.add.circle(dummyDisplay.homeX, dummyDisplay.homeY - 10, 34, 0xffffff, 0.75);

        this.fxLayer.add(flash);
        this.tweens.add({
            targets: flash,
            alpha: 0,
            scale: 1.8,
            duration: 120,
            ease: 'Quad.easeOut',
            onComplete: () => {
                flash.destroy();
            }
        });
    }

    private spawnSlashBurst (targetImpact: Phaser.Math.Vector2, slashCount: number)
    {
        if (!this.fxLayer) {
            return;
        }

        for (let index = 0; index < slashCount; index += 1) {
            this.time.delayedCall(index * 55, () => {
                if (!this.fxLayer) {
                    return;
                }

                const slash = this.add.container(targetImpact.x + (index * 8), targetImpact.y + ((index % 2 === 0 ? -1 : 1) * 10));
                const mainStrike = this.add.rectangle(0, 0, 92 - (index * 8), 10, 0xffffff).setStrokeStyle(3, 0x000000).setAngle(-36 + (index * 12));
                const accentStrike = this.add.rectangle(8, -6, 56, 5, 0xffd54a).setAngle(-36 + (index * 12));

                slash.add([mainStrike, accentStrike]);
                slash.setScale(0.65 + (index * 0.1));
                this.fxLayer.add(slash);

                this.tweens.add({
                    targets: slash,
                    alpha: 0,
                    scaleX: slash.scaleX + 0.5,
                    scaleY: slash.scaleY + 0.35,
                    duration: 110,
                    ease: 'Quad.easeOut',
                    onComplete: () => {
                        slash.destroy();
                    }
                });
            });
        }
    }
}
