import 'package:flutter/material.dart';

import 'per_row.dart';

class PaymentsPage extends StatelessWidget {
  const PaymentsPage({super.key, required this.names});

  final List<String> names;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        const SummaryRow(),
        Expanded(
          child: ListView.builder(
            itemCount: names.length,
            itemBuilder: (context, index) => index == 0
                ? const ListHeader()
                : PaymentRow(name: names[index], onOpen: () => AppNav.to(context, const RowDetails())),
          ),
        ),
      ],
    );
  }
}

class MessagesPage extends StatelessWidget {
  const MessagesPage({super.key, required this.messages});

  final List<String> messages;

  Widget _bubble(String text) => MessageBubble(text: text);

  Widget _hint() {
    return Semantics(
      identifier: 'claims.rows.messages.hint',
      child: InkWell(onTap: () {}, child: const Text('Try asking')),
    );
  }

  Widget _reaction(String text) {
    return Semantics(
      identifier: 'claims.rows.messages.react',
      child: InkWell(onTap: () {}, child: Text(text)),
    );
  }

  @override
  Widget build(BuildContext context) {
    return ListView(
      children: [
        _hint(),
        ...messages.map((message) {
          return Column(children: [_bubble(message), _reaction(message)]);
        }),
      ],
    );
  }
}

class BoxesPage extends StatelessWidget {
  const BoxesPage({super.key, required this.names});

  final List<String> names;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        // The one box with an edit button.
        const TitledBox(showEdit: true, child: Text('all')),
        // One box per name: none of them asks for the edit button, and only the first is pinned.
        for (var index = 0; index < names.length; index++) TitledBox(pinned: index == 0, child: Text(names[index])),
      ],
    );
  }
}

class RankingPage extends StatelessWidget {
  const RankingPage({super.key, required this.names});

  final List<String> names;

  /// One row per name, then one footer: which of the two a comparison of the index picks is not read.
  Widget _item(int index) {
    if (index < names.length) {
      return RankedRow(position: index, name: names[index]);
    } else {
      return Semantics(
        identifier: 'claims.rows.ranking.more',
        child: TextButton(onPressed: () {}, child: const Text('Load more')),
      );
    }
  }

  Widget _entry(int index) {
    if (index == names.length) {
      return Semantics(
        identifier: 'claims.rows.ranking.top',
        child: TextButton(onPressed: () {}, child: const Text('Back to top')),
      );
    }
    return Semantics(
      identifier: 'claims.rows.ranking.entry',
      child: InkWell(onTap: () {}, child: Text(names[index])),
    );
  }

  Widget _tail(int index) {
    if (index != names.length) {
      return Text(names[index]);
    }
    return Semantics(
      identifier: 'claims.rows.ranking.tail',
      child: TextButton(onPressed: () {}, child: const Text('That is all')),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        for (var place = 0; place < names.length; place++) RankedRow(position: place, name: names[place]),
        Expanded(child: ListView.builder(itemCount: names.length + 1, itemBuilder: (context, index) => _tail(index))),
        Expanded(child: ListView.builder(itemCount: names.length + 1, itemBuilder: (context, index) => _item(index))),
        Expanded(child: ListView.builder(itemCount: names.length + 1, itemBuilder: (context, index) => _entry(index))),
        Expanded(
          child: ListView.builder(
            itemCount: names.length + 1,
            itemBuilder: (context, index) => index != names.length
                ? Text(names[index])
                : Semantics(
                    identifier: 'claims.rows.ranking.end',
                    child: TextButton(onPressed: () {}, child: const Text('End of list')),
                  ),
          ),
        ),
      ],
    );
  }
}

class CardsPage extends StatelessWidget {
  const CardsPage({super.key, required this.names});

  final List<String> names;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        const CardFace(name: 'selected'),
        for (final name in names) CardFace(name: name, compact: true, showChip: false),
        for (final name in names) legacyRow(name: name),
        IndexedStack(children: [for (final name in names) ArchivePage(name: name)]),
      ],
    );
  }
}

class IntroPage extends StatelessWidget {
  const IntroPage({super.key, required this.titles});

  final List<String> titles;
  static final PageController _narrow = PageController(
    initialPage: 1,
    viewportFraction: 0.4,
  );

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Expanded(
          child: PageView.builder(
            itemCount: titles.length,
            itemBuilder: (context, index) => IntroSlide(title: titles[index]),
          ),
        ),
        CarouselSlider.builder(
          itemCount: titles.length,
          itemBuilder: (context, index, realIndex) => Semantics(
            identifier: 'claims.rows.intro.banner',
            child: InkWell(onTap: () {}, child: Text('banner ${titles[index]}')),
          ),
        ),
        // Pages narrower than the screen: the neighbours of the current one are visible.
        CarouselSlider.builder(
          options: CarouselOptions(viewportFraction: 0.72),
          itemCount: titles.length,
          itemBuilder: (context, index, realIndex) => Semantics(
            identifier: 'claims.rows.intro.offer',
            child: InkWell(onTap: () {}, child: Text('offer ${titles[index]}')),
          ),
        ),
        Expanded(
          child: PageView.builder(
            controller: _narrow,
            itemCount: titles.length,
            itemBuilder: (context, index) => Semantics(
              identifier: 'claims.rows.intro.service',
              child: InkWell(onTap: () {}, child: Text('service ${titles[index]}')),
            ),
          ),
        ),
      ],
    );
  }
}
