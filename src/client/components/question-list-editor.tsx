import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ConfirmButton } from "@/components/confirm-button";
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

export function areQuestionsEqual(a: QuestionInput[], b: QuestionInput[]): boolean {
  return (
    a.length === b.length && a.every(({ text, alwaysAsk }, i) => text === b[i]!.text && alwaysAsk === b[i]!.alwaysAsk)
  );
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

  const fieldIdOf = (question: QuestionInput) => `${id}-${keyOf(question)}`;

  // The id of the element that takes the focus once the changed list is on the page.
  const focusNext = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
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
    const target = index + step;
    // At either end the pressed arrow gets disabled, which would drop the focus.
    if (target === 0) focusNext.current = `${fieldIdOf(value[index]!)}-down`;
    if (target === value.length - 1) focusNext.current = `${fieldIdOf(value[index]!)}-up`;
    [next[index], next[target]] = [next[target]!, next[index]!];
    onChange(next);
  };

  const add = () => {
    const question = { text: "", alwaysAsk: false };
    focusNext.current = fieldIdOf(question);
    onChange([...value, question]);
  };

  const remove = (index: number) => {
    focusNext.current = fieldIdOf((value[index + 1] ?? value[index - 1])!);
    onChange(value.filter((_, i) => i !== index));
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
          const fieldId = fieldIdOf(question);
          const number = index + 1;
          const problem = showErrors ? textProblem(question.text) : null;

          const blank = !question.text.trim();
          const removeButton = (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="text-destructive hover:text-destructive"
              aria-label={t("questions.remove", { number })}
              disabled={value.length === 1}
              onClick={blank ? () => remove(index) : undefined}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          );

          return (
            <li key={fieldId}>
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
                        id={`${fieldId}-up`}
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
                        id={`${fieldId}-down`}
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t("questions.moveDown", { number })}
                        disabled={index === value.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDown aria-hidden="true" />
                      </Button>
                      {blank ? (
                        removeButton
                      ) : (
                        <ConfirmButton
                          title={t("questions.removeTitle", { number })}
                          description={t("questions.removeDescription")}
                          confirmLabel={t("questions.removeConfirm")}
                          onConfirm={() => remove(index)}
                        >
                          {removeButton}
                        </ConfirmButton>
                      )}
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
