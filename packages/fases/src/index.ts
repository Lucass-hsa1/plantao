import type { Falha } from 'plantao-motor'
import { comandoFantasma } from './comando-fantasma/falha.ts'
import { discoCheio } from './disco-cheio/falha.ts'

export { comandoFantasma, discoCheio }
export const FALHAS: Falha[] = [discoCheio, comandoFantasma]
