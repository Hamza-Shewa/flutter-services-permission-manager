import 'package:flutter/material.dart';

import 'self_identified.dart';

class CheckoutPage extends StatelessWidget {
  const CheckoutPage({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        ConfirmButton(onPressed: () {}),
        ConfirmButton(onPressed: () {}),
        const AmountField(label: 'from'),
        const AmountField(label: 'to'),
        const DateField(semanticsIdentifier: 'claims.checkout.date', enabled: false),
        ChoiceDialog(onSelected: (_) {}),
        const HalfDialog(),
        const PlainPair(),
        const ActionPair(
          primarySemanticsIdentifier: 'claims.checkout.go',
          secondarySemanticsIdentifier: 'claims.checkout.back',
        ),
      ],
    );
  }
}

class ReceiptPage extends StatelessWidget {
  const ReceiptPage({super.key, required this.paid});

  final bool paid;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        // Only one of the two is ever built.
        if (paid) ConfirmButton(onPressed: () {}) else ConfirmButton(onPressed: () {}),
        const ChoiceDialog(),
        const HalfDialog(),
        const PlainPair(),
        const ActionPair(
          primarySemanticsIdentifier: 'claims.receipt.go',
          secondarySemanticsIdentifier: 'claims.receipt.back',
        ),
      ],
    );
  }
}

class RepeatedPage extends StatelessWidget {
  const RepeatedPage({super.key, required this.names});

  final List<String> names;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Expanded(
          child: ListView.builder(
            itemCount: names.length,
            itemBuilder: (context, index) => ConfirmButton(onPressed: () {}),
          ),
        ),
        Row(
          children: List.generate(3, (index) {
            return Semantics(
              identifier: 'claims.tabs.tab',
              child: GestureDetector(onTap: () {}, child: Text('$index')),
            );
          }),
        ),
        Wrap(
          children: names.map((name) {
            return Semantics(
              identifier: 'claims.chip.$name',
              child: ChoiceChip(label: Text(name), selected: false, onSelected: (_) {}),
            );
          }).toList(),
        ),
        // The identifier is on the list, not on its rows.
        Semantics(
          identifier: 'claims.repeated.list',
          child: ListView.builder(
            itemCount: names.length,
            itemBuilder: (context, index) => ListTile(title: Text(names[index]), onTap: () {}),
          ),
        ),
      ],
    );
  }
}
