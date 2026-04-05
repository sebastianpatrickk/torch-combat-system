import { EventBus } from '../EventBus';
import { Scene } from 'phaser';
import type { BattlefieldSnapshot } from '../battlefield';

const DUMMY_LAYOUT = [
    { id: 'dummy-1', x: 0.64, y: 0.18 },
    { id: 'dummy-2', x: 0.8, y: 0.41 },
    { id: 'dummy-3', x: 0.66, y: 0.59 }
] as const;

const DEFAULT_SNAPSHOT: BattlefieldSnapshot = {
    allEnemiesDefeated: false,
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

export class Game extends Scene
{
    private snapshot: BattlefieldSnapshot = DEFAULT_SNAPSHOT;
    private dummyBounds = new Map<string, Phaser.Geom.Rectangle>();

    constructor ()
    {
        super('Game');
    }

    create ()
    {
        this.cameras.main.setBackgroundColor(0x7fd03e);

        EventBus.on('battlefield-state-updated', this.handleBattlefieldStateUpdated, this);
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
        this.renderBattlefield();
    }

    private handleResize ()
    {
        this.renderBattlefield();
    }

    private handleShutdown ()
    {
        EventBus.off('battlefield-state-updated', this.handleBattlefieldStateUpdated, this);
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

        const cardId = event.dataTransfer?.getData('text/plain');

        if (!cardId) {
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

        if (!targetId) {
            return;
        }

        EventBus.emit('battle-card-dropped-on-target', {
            cardId,
            targetId
        });
    };

    private renderBattlefield ()
    {
        this.children.removeAll(true);
        this.dummyBounds.clear();

        const width = this.scale.width;
        const height = this.scale.height;

        this.add.rectangle(0, 0, width, height, 0x7fd03e).setOrigin(0);
        this.add.rectangle(0, 0, width, height * 0.18, 0x92e34c).setOrigin(0);
        this.add.rectangle(0, height * 0.7, width, height * 0.3, 0x73c337).setOrigin(0);

        this.drawTrees(width, height);
        this.drawFlowers(width, height);
        this.drawRocks(width, height);
        this.drawPlayer(width, height);

        for (const dummyLayout of DUMMY_LAYOUT) {
            const dummyState = this.snapshot.dummies.find((dummy) => dummy.id === dummyLayout.id);

            if (dummyState) {
                this.drawDummy(dummyState, dummyLayout.x * width, dummyLayout.y * height);
            }
        }

        if (this.snapshot.allEnemiesDefeated) {
            this.add.rectangle(width / 2, height * 0.22, 320, 92, 0xfff8dd)
                .setStrokeStyle(4, 0x000000);

            this.add.text(width / 2, height * 0.2, 'BATTLE CLEARED', {
                fontFamily: 'monospace',
                fontSize: '18px',
                color: '#111111',
                fontStyle: 'bold'
            }).setOrigin(0.5);

            this.add.text(width / 2, height * 0.245, 'All Dummies Defeated', {
                fontFamily: 'monospace',
                fontSize: '24px',
                color: '#111111',
                fontStyle: 'bold'
            }).setOrigin(0.5);
        }
    }

    private drawTrees (width: number, height: number)
    {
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

            this.add.rectangle(tree.x, tree.y + 28 * tree.scale, trunkWidth, trunkHeight, 0x8d5330)
                .setStrokeStyle(4, 0x000000);
            this.add.ellipse(tree.x, tree.y, 74 * tree.scale, 54 * tree.scale, 0x2c8b42)
                .setStrokeStyle(4, 0x000000);
            this.add.ellipse(tree.x - 20 * tree.scale, tree.y + 16 * tree.scale, 48 * tree.scale, 42 * tree.scale, 0x37a14d)
                .setStrokeStyle(4, 0x000000);
            this.add.ellipse(tree.x + 20 * tree.scale, tree.y + 16 * tree.scale, 48 * tree.scale, 42 * tree.scale, 0x37a14d)
                .setStrokeStyle(4, 0x000000);
        }
    }

    private drawFlowers (width: number, height: number)
    {
        const flowers = [
            { x: width * 0.2, y: height * 0.43 },
            { x: width * 0.55, y: height * 0.82 },
            { x: width * 0.73, y: height * 0.28 }
        ];

        for (const flower of flowers) {
            this.add.rectangle(flower.x, flower.y - 8, 12, 12, 0xffffff).setStrokeStyle(2, 0x000000);
            this.add.rectangle(flower.x, flower.y + 8, 12, 12, 0xffffff).setStrokeStyle(2, 0x000000);
            this.add.rectangle(flower.x - 8, flower.y, 12, 12, 0xffffff).setStrokeStyle(2, 0x000000);
            this.add.rectangle(flower.x + 8, flower.y, 12, 12, 0xffffff).setStrokeStyle(2, 0x000000);
            this.add.rectangle(flower.x, flower.y, 12, 12, 0xf5d548).setStrokeStyle(2, 0x000000);
        }
    }

    private drawRocks (width: number, height: number)
    {
        this.add.ellipse(width * 0.44, height * 0.18, 70, 44, 0xb9c0ca).setStrokeStyle(4, 0x000000);
        this.add.ellipse(width * 0.49, height * 0.26, 48, 30, 0xb9c0ca).setStrokeStyle(4, 0x000000);
    }

    private drawPlayer (width: number, height: number)
    {
        const x = width * 0.32;
        const y = height * 0.55;

        this.add.rectangle(x, y - 86, 124, 28, 0xffffff).setStrokeStyle(4, 0x000000);
        this.add.text(x, y - 86, '100/100', {
            fontFamily: 'monospace',
            fontSize: '18px',
            color: '#111111',
            fontStyle: 'bold'
        }).setOrigin(0.5);

        this.add.rectangle(x, y - 52, 124, 22, 0x4f0808).setStrokeStyle(4, 0x000000);
        this.add.rectangle(x, y - 52, 116, 14, 0xde2a2a);

        this.add.rectangle(x - 30, y - 20, 38, 14, 0xa75a37).setStrokeStyle(3, 0x000000).setAngle(-38);
        this.add.rectangle(x - 25, y - 32, 28, 6, 0xd9dee5).setAngle(-38);
        this.add.rectangle(x + 4, y - 35, 34, 34, 0xf6d3a5).setStrokeStyle(3, 0x000000);
        this.add.rectangle(x, y + 2, 46, 40, 0x51639a).setStrokeStyle(3, 0x000000);
        this.add.rectangle(x - 28, y + 8, 14, 18, 0xf6d3a5).setStrokeStyle(3, 0x000000);
        this.add.rectangle(x + 28, y + 8, 14, 18, 0xf6d3a5).setStrokeStyle(3, 0x000000);
        this.add.rectangle(x - 11, y + 40, 14, 32, 0x694228).setStrokeStyle(3, 0x000000);
        this.add.rectangle(x + 11, y + 40, 14, 32, 0x694228).setStrokeStyle(3, 0x000000);

        this.add.rectangle(x, y + 78, 70, 36, 0xffffff).setStrokeStyle(4, 0x000000);
        this.add.text(x, y + 78, 'YOU', {
            fontFamily: 'monospace',
            fontSize: '18px',
            color: '#111111',
            fontStyle: 'bold'
        }).setOrigin(0.5);
    }

    private drawDummy (dummyState: BattlefieldSnapshot['dummies'][number], x: number, y: number)
    {
        const container = this.add.container(x, y);
        const interactiveBounds = new Phaser.Geom.Rectangle(x - 70, y - 120, 140, 188);

        this.dummyBounds.set(dummyState.id, interactiveBounds);

        const zone = this.add.rectangle(0, -22, 140, 188, 0x000000, 0);

        zone.setInteractive({ useHandCursor: !dummyState.isDead });
        zone.on('pointerdown', () => {
            if (!dummyState.isDead) {
                EventBus.emit('battle-target-selected', dummyState.id);
            }
        });

        container.add(zone);

        if (dummyState.stackedCards.length > 0) {
            dummyState.stackedCards.forEach((card, index) => {
                const offsetX = (index - ((dummyState.stackedCards.length - 1) / 2)) * 26;
                const offsetY = -124 - (index * 8);
                const fillColor = card.type === 'payload' ? 0xfcf3d7 : 0xe6edf9;
                const stackTile = this.add.rectangle(offsetX, offsetY, 42, 42, fillColor).setStrokeStyle(3, 0x000000);
                const stackText = this.add.text(offsetX, offsetY, card.initials, {
                    fontFamily: 'monospace',
                    fontSize: '15px',
                    color: '#111111',
                    fontStyle: 'bold'
                }).setOrigin(0.5);

                container.add([stackTile, stackText]);
            });
        }

        container.add(this.add.rectangle(0, -86, 124, 28, 0xffffff).setStrokeStyle(4, 0x000000));
        container.add(this.add.text(0, -86, `${dummyState.currentHp}/${dummyState.maxHp}`, {
            fontFamily: 'monospace',
            fontSize: '18px',
            color: '#111111',
            fontStyle: 'bold'
        }).setOrigin(0.5));

        container.add(this.add.rectangle(0, -52, 124, 22, 0x4f0808).setStrokeStyle(4, 0x000000));
        container.add(this.add.rectangle(
            -58 + (((Math.max(0, dummyState.currentHp) / dummyState.maxHp) * 116) / 2),
            -52,
            (Math.max(0, dummyState.currentHp) / dummyState.maxHp) * 116,
            14,
            dummyState.isDead ? 0x767676 : 0xde2a2a
        ));

        if (dummyState.isSelected && !dummyState.isDead) {
            container.add(this.add.rectangle(-42, -114, 18, 4, 0x000000));
            container.add(this.add.rectangle(-49, -104, 4, 18, 0x000000));
            container.add(this.add.rectangle(42, -114, 18, 4, 0x000000));
            container.add(this.add.rectangle(49, -104, 4, 18, 0x000000));
            container.add(this.add.rectangle(-42, 8, 18, 4, 0x000000));
            container.add(this.add.rectangle(-49, -2, 4, 18, 0x000000));
            container.add(this.add.rectangle(42, 8, 18, 4, 0x000000));
            container.add(this.add.rectangle(49, -2, 4, 18, 0x000000));
        }

        container.add(this.add.circle(0, -26, 14, 0xb87645).setStrokeStyle(3, 0x000000));
        container.add(this.add.rectangle(0, 3, 14, 52, 0x915a2f).setStrokeStyle(3, 0x000000));
        container.add(this.add.rectangle(0, -6, 60, 16, 0x915a2f).setStrokeStyle(3, 0x000000));
        container.add(this.add.rectangle(0, 42, 56, 14, 0xcf9658).setStrokeStyle(3, 0x000000));
        container.add(this.add.rectangle(-12, 54, 8, 12, 0x6f4525).setStrokeStyle(3, 0x000000));
        container.add(this.add.rectangle(12, 54, 8, 12, 0x6f4525).setStrokeStyle(3, 0x000000));

        container.add(this.add.rectangle(0, 98, 110, 38, 0xffffff).setStrokeStyle(4, 0x000000));
        container.add(this.add.text(0, 98, dummyState.label.toUpperCase(), {
            fontFamily: 'monospace',
            fontSize: '18px',
            color: '#111111',
            fontStyle: 'bold'
        }).setOrigin(0.5));

        if (dummyState.isDead) {
            container.add(this.add.rectangle(0, -14, 92, 6, 0x000000).setAngle(45));
            container.add(this.add.rectangle(0, -14, 92, 6, 0x000000).setAngle(-45));
            container.setAlpha(0.55);
        }
    }
}
