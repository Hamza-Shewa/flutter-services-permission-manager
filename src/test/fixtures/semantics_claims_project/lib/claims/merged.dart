import 'package:flutter/cupertino.dart';
import 'package:flutter/material.dart';

import 'self_identified.dart';

/// One merged node: the checkbox inside the row is not a second control.
class TermsRow extends StatelessWidget {
  const TermsRow({super.key, required this.accepted, required this.onToggle});

  final bool accepted;
  final VoidCallback onToggle;

  @override
  Widget build(BuildContext context) {
    return MergeSemantics(
      child: Semantics(
        identifier: 'claims.terms.accept',
        child: InkWell(
          onTap: onToggle,
          child: Row(
            children: [
              Checkbox(value: accepted, onChanged: (_) => onToggle()),
              const Text('I accept'),
            ],
          ),
        ),
      ),
    );
  }
}

/// The identifier is written on the child of the tap surface; both land on one node.
class MerchantRow extends StatelessWidget {
  const MerchantRow({super.key, required this.name});

  final String name;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: () => Navigator.of(context).pushNamed('/merchant'),
      child: Semantics(
        identifier: 'claims.merchant.row',
        child: ListTile(title: Text(name)),
      ),
    );
  }
}

/// A tap surface over a display-only field: the surface is the control, the field under AbsorbPointer is not.
class YearField extends StatelessWidget {
  const YearField({super.key});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'Year',
      child: GestureDetector(
        onTap: () => showDatePicker(context: context, firstDate: DateTime(2000), lastDate: DateTime(2030)),
        child: const AbsorbPointer(child: AmountField(label: 'year')),
      ),
    );
  }
}

class Segments extends StatelessWidget {
  const Segments({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        CupertinoSlidingSegmentedControl<int>(
          groupValue: 0,
          children: const {0: Text('New'), 1: Text('History')},
          onValueChanged: (_) {},
        ),
        CalendarDatePicker(
          initialDate: DateTime(2026),
          firstDate: DateTime(2000),
          lastDate: DateTime(2030),
          onDateChanged: (_) {},
        ),
      ],
    );
  }
}
