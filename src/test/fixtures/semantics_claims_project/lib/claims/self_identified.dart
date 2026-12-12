import 'package:flutter/material.dart';

/// One control, one literal identifier written inside the widget.
class ConfirmButton extends StatelessWidget {
  const ConfirmButton({super.key, required this.onPressed});

  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'claims.confirm',
      child: FilledButton(onPressed: onPressed, child: const Text('Confirm')),
    );
  }
}

/// One control, and every instance gets its own identifier from its label.
class AmountField extends StatelessWidget {
  const AmountField({super.key, required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: 'claims.amount.$label',
      child: TextField(decoration: InputDecoration(labelText: label)),
    );
  }
}

/// Several controls, all identified with literals: a container, not a control.
class ChoiceDialog extends StatelessWidget {
  const ChoiceDialog({super.key, this.onSelected});

  final ValueChanged<bool>? onSelected;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: 'claims.choice.yes',
          child: TextButton(onPressed: () => onSelected?.call(true), child: const Text('Yes')),
        ),
        Semantics(
          identifier: 'claims.choice.no',
          child: TextButton(onPressed: () => onSelected?.call(false), child: const Text('No')),
        ),
      ],
    );
  }
}

/// Uses literal identifiers already, but one control was forgotten.
class HalfDialog extends StatelessWidget {
  const HalfDialog({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: 'claims.half.ok',
          child: TextButton(onPressed: () {}, child: const Text('OK')),
        ),
        OutlinedButton(onPressed: () {}, child: const Text('Cancel')),
      ],
    );
  }
}

/// Several controls and no identifiers at all: each instance needs a prefix.
class PlainPair extends StatelessWidget {
  const PlainPair({super.key});

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        IconButton(onPressed: () {}, icon: const Icon(Icons.remove)),
        IconButton(onPressed: () {}, icon: const Icon(Icons.add)),
      ],
    );
  }
}

/// One identifier parameter per control, under names of its own.
class ActionPair extends StatelessWidget {
  const ActionPair({
    super.key,
    required this.primarySemanticsIdentifier,
    required this.secondarySemanticsIdentifier,
  });

  final String primarySemanticsIdentifier;
  final String secondarySemanticsIdentifier;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Semantics(
          identifier: primarySemanticsIdentifier,
          child: FilledButton(onPressed: () {}, child: const Text('Go')),
        ),
        Semantics(
          identifier: secondarySemanticsIdentifier,
          child: OutlinedButton(onPressed: () {}, child: const Text('Back')),
        ),
      ],
    );
  }
}

/// `enabled: false` only stops typing here: a tap still opens the picker.
class DateField extends StatelessWidget {
  const DateField({super.key, required this.semanticsIdentifier, this.enabled = true});

  final String semanticsIdentifier;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      identifier: semanticsIdentifier,
      child: GestureDetector(
        onTap: () => showDatePicker(context: context, firstDate: DateTime(2000), lastDate: DateTime(2030)),
        child: AbsorbPointer(child: TextField(enabled: enabled)),
      ),
    );
  }
}
