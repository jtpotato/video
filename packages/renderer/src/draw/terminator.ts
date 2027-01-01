/** @layout Solar terminator math: declination, equation of time, subsolar point */

import type { LonLat } from '../map/projection.ts';

const DEG = Math.PI / 180;
const MS_PER_DAY = 86400000;

export function solarDeclination(day: number): number {
  return -23.44 * Math.cos(DEG * (360 / 365) * (day + 10));
}

export function equationOfTime(day: number): number {
  const b = DEG * (360 / 365) * (day - 81);
  return 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
}

function dayOfYear(date: Date): number {
  const start = Date.UTC(date.getUTCFullYear(), 0, 1);
  return 1 + (date.getTime() - start) / MS_PER_DAY;
}

function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function subsolarPoint(date: Date): LonLat {
  const day = dayOfYear(date);
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const lon = 15 * (12 - hours - equationOfTime(day) / 60);
  return [wrapLon(lon), solarDeclination(day)];
}

export function terminatorDate(at: string, time: number, speed: number): Date {
  return new Date(Date.parse(at) + time * 1000 * speed);
}
