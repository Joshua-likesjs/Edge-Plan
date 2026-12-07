/**
 * Edge Plan — User id padrão (V1, sem autenticação).
 *
 * IMPORTANTE: este é o ÚNICO ponto do código que define o user_id usado
 * tanto para GRAVAR dificuldades (POST /api/attempt/finish) quanto para
 * LER dificuldades (/dificuldades). Garantir fonte única elimina a
 * divergência de user_id que fazia as dificuldades "sumirem".
 */
export const DEFAULT_USER_ID = 'default';
