import 'package:flutter/material.dart';

Future<void> showPicker(BuildContext context) {
  final Widget dialog = PickerDialog(onPicked: (_) {});
  return showDialog<void>(context: context, builder: (_) => dialog);
}

/// One control of its own and a private widget with two more: three controls, each at its own line.
/// The call that builds the dialog is not a fourth.
class PickerDialog extends StatefulWidget {
  const PickerDialog({super.key, required this.onPicked});

  final ValueChanged<DateTime> onPicked;

  @override
  State<PickerDialog> createState() => _PickerDialogState();
}

class _PickerDialogState extends State<PickerDialog> {
  DateTime _selected = DateTime(2024);

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        CalendarDatePicker(
          initialDate: _selected,
          firstDate: DateTime(2020),
          lastDate: DateTime(2030),
          onDateChanged: (value) => setState(() => _selected = value),
        ),
        _PickerFooter(
          child: _PickerActions(
            onCancel: () => Navigator.of(context).pop(),
            onConfirm: () => widget.onPicked(_selected),
          ),
        ),
      ],
    );
  }
}

/// Layout only.
class _PickerFooter extends StatelessWidget {
  const _PickerFooter({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) => Padding(padding: const EdgeInsets.all(8), child: child);
}

class _PickerActions extends StatelessWidget {
  const _PickerActions({required this.onCancel, required this.onConfirm});

  final VoidCallback onCancel;
  final VoidCallback onConfirm;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        TextButton(onPressed: onCancel, child: const Text('Cancel')),
        TextButton(onPressed: onConfirm, child: const Text('Confirm')),
      ],
    );
  }
}

/// One control and a container that it only shows from a handler: still one control, named where it is built.
class MoreButton extends StatelessWidget {
  const MoreButton({super.key});

  @override
  Widget build(BuildContext context) {
    return IconButton(
      onPressed: () => showModalBottomSheet<void>(
        context: context,
        builder: (_) => _PickerActions(onCancel: () {}, onConfirm: () {}),
      ),
      icon: const Icon(Icons.more_horiz),
    );
  }
}

/// The same shape with an identifier parameter: the author made it one control, named by its call sites.
class NamedPicker extends StatelessWidget {
  const NamedPicker({super.key, required this.semanticsIdentifier});

  final String semanticsIdentifier;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Semantics(
          identifier: semanticsIdentifier,
          child: CalendarDatePicker(
            initialDate: DateTime(2024),
            firstDate: DateTime(2020),
            lastDate: DateTime(2030),
            onDateChanged: (_) {},
          ),
        ),
        _PickerActions(onCancel: () {}, onConfirm: () {}),
      ],
    );
  }
}

/// The buttons are built only where a caller asks for them, and this caller does not.
class CompactCard extends StatelessWidget {
  const CompactCard({super.key, this.detailed = false});

  final bool detailed;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        InkWell(onTap: () {}, child: const Text('Card')),
        if (detailed) _PickerActions(onCancel: () {}, onConfirm: () {}),
      ],
    );
  }
}

class PickerToolbar extends StatelessWidget {
  const PickerToolbar({super.key});

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Semantics(identifier: 'claims.picker.more', child: const MoreButton()),
        const NamedPicker(semanticsIdentifier: 'claims.picker.named'),
        // A comment that ends in a word and a full stop is no part of the call below: kept for old.
        TextButton(onPressed: () => showPicker(context), child: const Text('Legacy picker')),
        // Nor is one that ends in const
        IconButton(onPressed: () {}, icon: const Icon(Icons.today)),
        Semantics(identifier: 'claims.picker.card', child: const CompactCard()),
        Semantics(
          identifier: 'claims.picker.open',
          child: TextButton(onPressed: () => showPicker(context), child: const Text('Pick a date')),
        ),
      ],
    );
  }
}
