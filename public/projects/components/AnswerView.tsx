import { t } from '../../workspace/locale.ts';
import type { ReactNode } from 'react';
import { verdictsOf } from '../../../src/shared/book.ts';
import type { Answers, PlanStage } from '../../../src/shared/book.ts';
import type { ProjectView } from '../../../src/shared/projects.ts';
import { partsOf } from '../../../src/shared/stages.ts';
import { dateText } from '../../today/view-options.ts';
import { answerLines, habitTitles, hoursText, stepNumbers, verdictText } from '../book-text.ts';
import type { BookQuestion } from '../book-text.ts';

const Chips = ({ items }: { items: (string | null | false | undefined)[] }) => <div className="answer-chips">{items.filter(Boolean).map((item, index) => <span key={index}>{item}</span>)}</div>;
// The parts of one sentence side by side: what leads to what.
const Chain = ({ links, verdict }: { links: (readonly [string, string])[]; verdict?: { seen: string; holds: boolean } | undefined }) => <div className="answer-card">
  <dl className="answer-chain">{links.filter(([, text]) => text).map(([label, text]) => <div key={label}><dt>{label}</dt><dd>{text}</dd></div>)}</dl>
  {verdict && <p className="answer-verdict" data-holds={verdict.holds}>{verdictText(verdict)}</p>}
</div>;
// A stage with what it is made of inside it, then its small steps, in the order they are done in.
function Stage({ stage, path }: { stage: PlanStage; path: PlanStage[] }): ReactNode {
  const parts = partsOf(path, stage.id);
  return <section className="answer-card answer-stage"><span className="map-number" aria-hidden="true">{path.indexOf(stage) + 1}</span><h4>{stage.title}</h4>
    {parts.map(part => <Stage key={part.id} stage={part} path={path} />)}
    {stage.steps.length > 0 && <ol>{stage.steps.map(step => <li key={step.id}>{step.title}</li>)}</ol>}</section>;
}

// One answer of the book, drawn so that its shape is seen at once. Null when nothing was written.
export function AnswerView({ question, answers, view }: { question: BookQuestion; answers: Answers; view: ProjectView }): ReactNode {
  if (!answerLines(question, answers, view).length) return null;
  const verdicts = verdictsOf(view.log), against = (id: string | null) => answers.deaths.find(death => death.id === id)?.text;
  switch (question) {
    case 'want': return <p className="answer-want">{answers.want}</p>;
    case 'path': return <div className="answer-cards">{partsOf(answers.path, null).map(stage => <Stage key={stage.id} stage={stage} path={answers.path} />)}</div>;
    case 'guesses': return answers.guesses.map(guess => <Chain key={guess.id} verdict={verdicts[guess.id]} links={[[t('Because I do this'), guess.act], [t('this happens'), guess.effect], [t('and so I see'), guess.sign]]} />);
    case 'others': return (answers.others ?? []).map(other => <Chain key={other.id} verdict={verdicts[other.id]} links={[[t('Who'), other.who], [t('needs to'), other.act], [t('and would want to, because'), other.why]]} />);
    case 'deaths': return <div className="answer-cards">{answers.deaths.filter(death => death.text).map(death => <p key={death.id} className="answer-card">{death.text}</p>)}</div>;
    case 'holds': return <>{answers.personas.length > 0 && <Chips items={answers.personas} />}
      <div className="answer-cards">{answers.holds.filter(hold => hold.text).map((hold, index) => <div key={index} className="answer-card"><p>{hold.text}</p>{against(hold.death) && <small>{t('or else: {0}', against(hold.death)!)}</small>}</div>)}</div></>;
    case 'losses': return <Chips items={answers.losses} />;
    case 'means': {
      const steps = stepNumbers(answers.path), solvedIn = (id: string | null) => steps.find(step => step.id === id)?.label ?? view.tickets.find(step => step.id === id)?.title;
      return <><Chips items={[answers.until && t('By {0}', dateText(answers.until)), answers.hours !== null && t('{0} a week', hoursText(Math.round(answers.hours * 60))), habitTitles(view) && t('Counted by: {0}', habitTitles(view)), ...answers.have.filter(Boolean).map(item => t('I have: {0}', item))]} />
        {answers.lacks.filter(lack => lack.text).map(lack => <Chain key={lack.id} links={[[t('Still missing'), lack.text], [t('I solve it in'), solvedIn(lack.stepId) ?? '']]} />)}</>;
    }
    default: return answerLines(question, answers, view).map((line, index) => <p key={index}>{line}</p>);
  }
}
