import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { LIMITS, type QuestionInput } from "../../shared/contract";

function textProblem(text: string): "empty" | "tooLong" | null {
  const { length } = text.trim();
  if (length === 0) return "empty";
  return length > LIMITS.questionText ? "tooLong" : null;
}

export function areQuestionsValid(questions: QuestionInput[]): boolean {
  return questions.every((question) => textProblem(question.text) === null);
}

export function QuestionListEditor({
  value,
  onChange,
  showErrors = false,
}: {
  value: QuestionInput[];
  onChange: (questions: QuestionInput[]) => void;
  showErrors?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();

  // Questions have no ids, so each object gets a key here and an edited copy inherits it.
  const keys = useRef(new WeakMap<QuestionInput, number>());
  const lastKey = useRef(0);
  const keyOf = (question: QuestionInput) => {
    let key = keys.current.get(question);
    if (key === undefined) keys.current.set(question, (key = ++lastKey.current));
    return key;
  };

  const added = useRef<QuestionInput | null>(null);
  useEffect(() => {
    if (!added.current) return;
    document.getElementById(`${id}-${keyOf(added.current)}`)?.focus();
    added.current = null;
  });

  const update = (index: number, change: Partial<QuestionInput>) => {
    onChange(
      value.map((question, i) => {
        if (i !== index) return question;
        const next = { ...question, ...change };
        keys.current.set(next, keyOf(question));
        return next;
      }),
    );
  };

  const move = (index: number, step: -1 | 1) => {
    const next = [...value];
    [next[index], next[index + step]] = [next[index + step]!, next[index]!];
    onChange(next);
  };

  const add = () => {
    added.current = { text: "", alwaysAsk: false };
    onChange([...value, added.current]);
  };

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id={`${id}-title`} className="text-lg font-semibold">
          {t("questions.title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("questions.count", { count: value.length })}</p>
      </div>
      <p className="text-sm text-muted-foreground">{t("questions.alwaysAskHint")}</p>

      <ol className="flex flex-col gap-3">
        {value.map((question, index) => {
          const key = keyOf(question);
          const fieldId = `${id}-${key}`;
          const number = index + 1;
          const problem = showErrors ? textProblem(question.text) : null;

          return (
            <li key={key}>
              <Card className="gap-3 py-4">
                <CardContent className="flex flex-col gap-2 px-4">
                  <Label htmlFor={fieldId}>{t("questions.label", { number })}</Label>
                  <Textarea
                    id={fieldId}
                    value={question.text}
                    onChange={(event) => update(index, { text: event.target.value })}
                    aria-invalid={problem !== null}
                    aria-describedby={problem ? `${fieldId}-error` : undefined}
                  />
                  {problem && (
                    <p id={`${fieldId}-error`} className="text-sm text-destructive">
                      {problem === "empty"
                        ? t("questions.empty")
                        : t("validation.tooLong", { count: LIMITS.questionText })}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-h-11 items-center gap-3">
                      <Switch
                        id={`${fieldId}-always`}
                        checked={question.alwaysAsk}
                        onCheckedChange={(alwaysAsk) => update(index, { alwaysAsk })}
                      />
                      <Label htmlFor={`${fieldId}-always`} className="min-h-11">
                        {t("questions.alwaysAsk")}
                      </Label>
                    </div>
                    <div className="flex">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("questions.moveUp", { number })}
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUp aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("questions.moveDown", { number })}
                        disabled={index === value.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDown aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="text-destructive hover:text-destructive"
                        aria-label={t("questions.remove", { number })}
                        disabled={value.length === 1}
                        onClick={() => onChange(value.filter((_, i) => i !== index))}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ol>

      <Button type="button" variant="outline" onClick={add} disabled={value.length >= LIMITS.questions}>
        <Plus aria-hidden="true" />
        {t("questions.add")}
      </Button>
      {value.length >= LIMITS.questions && (
        <p className="text-sm text-muted-foreground">{t("questions.limit", { count: LIMITS.questions })}</p>
      )}
    </section>
  );
}
