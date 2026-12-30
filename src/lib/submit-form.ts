import type { FormEvent } from "react";

/**
 * À passer à `onSubmit` à la place de `<form action={handler}>` : React remet le
 * formulaire à zéro après une action, même refusée, et la saisie est perdue.
 */
export function submitForm(handler: (formData: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { submitter } = event.nativeEvent as SubmitEvent;
    handler(new FormData(event.currentTarget, submitter));
  };
}
