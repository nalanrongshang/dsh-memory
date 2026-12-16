const validScores=scores=>scores&&[scores.entail,scores.neutral,scores.contradict].every(Number.isFinite);
export const corroborationMargin=0.5;

export function guardDecision(guards,scores){
  const required=guards.required.length;
  if(scores.length!==required+guards.excluded.length||scores.some(entry=>!validScores(entry)))return 'unknown';
  let unknown=false;
  for(const [index,score] of scores.entries()){
    const [support,refute]=index<required?[score.entail,score.contradict]:[score.contradict,score.entail];
    if(refute>Math.max(support,score.neutral))return 'reject';
    if(!(support>Math.max(refute,score.neutral)))unknown=true;
  }
  return unknown?'unknown':'eligible';
}

export function legacyVeto(scores,margin){
  if(!validScores(scores))return true;
  return Math.max(scores.contradict,scores.neutral)-scores.entail>=margin;
}
