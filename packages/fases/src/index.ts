import type { Falha } from 'plantao-motor'
import { bancoCalado } from './banco-calado/falha.ts'
import { certificadoVencido } from './certificado-vencido/falha.ts'
import { comandoFantasma } from './comando-fantasma/falha.ts'
import { copiaQueNaoVolta } from './copia-que-nao-volta/falha.ts'
import { discoCheio } from './disco-cheio/falha.ts'
import { memoriaNoFim } from './memoria-no-fim/falha.ts'
import { reinicioEmLaco } from './reinicio-em-laco/falha.ts'

export { bancoCalado, certificadoVencido, comandoFantasma, copiaQueNaoVolta, discoCheio, memoriaNoFim, reinicioEmLaco }
/** Na ordem do painel, da mais fácil à mais difícil. */
export const FALHAS: Falha[] = [discoCheio, reinicioEmLaco, bancoCalado, certificadoVencido, memoriaNoFim, comandoFantasma, copiaQueNaoVolta]
