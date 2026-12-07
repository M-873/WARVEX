import './style.css';
import { GameApp } from './game/GameApp';

const canvas = document.getElementById('game-canvas');
if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error('Missing #game-canvas element');
}

new GameApp(canvas);
